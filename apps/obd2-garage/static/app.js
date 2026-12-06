/**
 * PWA de taller — shell v1 (misma-origen contra apps/shop-server).
 *
 * Local-first (docs §7): la cola de escritura vive en localStorage (motor
 * shop-core) y la caché de lectura en IndexedDB, alimentada por /sync/pull.
 * Sin conexión se sigue consultando y registrando; al volver la red se envía
 * la cola y se actualiza la caché. Sin framework ni paso de compilación.
 */

/**
 * Módulos puros de shop-core servidos por el propio servidor: ids UUID v7,
 * motor de sincronización (cola + lotes + reintentos) y caché de lectura.
 */
import {
    createSyncEngine, localStorageAdapter, uuidv7,
    createReadCache, idbCacheAdapter, qrSvg,
} from '/vendor/shop-core/index.js';

const TOKEN_KEY = 'shop.token.v1';
const ORG_KEY = 'shop.org.v1';
const DEVICE_KEY = 'shop.device.v1';
const SESSION_KEY = 'shop.session.v1'; // { email, name } para arrancar sin red

/** PWA personal donde aterriza el QR de emparejamiento (docs §7.6). */
const PERSONAL_APP_URL = 'https://rdsslab.github.io/obd2-garage/';

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value) => String(value ?? '')
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmtMoney = (cents, currency = 'USD') =>
    new Intl.NumberFormat('es', { style: 'currency', currency, maximumFractionDigits: 2 }).format((cents ?? 0) / 100);
const fmtKm = (m) => m == null ? '—' : `${new Intl.NumberFormat('es').format(Math.round(m / 100) / 10)} km`;
const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const state = {
    token: localStorage.getItem(TOKEN_KEY) || null,
    orgId: localStorage.getItem(ORG_KEY) || null,
    user: null,
    role: null,
    memberships: [],
    engine: null,
    syncAdapter: null,
    cache: null, // caché de lectura (IndexedDB) de la organización activa
    cacheReady: false,
    lastSyncedAt: null,
    online: navigator.onLine,
    appVersion: null, // de /health; se muestra en el panel de vinculación
    caches: { fuelTypes: [], maintenanceTypes: [] },
};

// Versión servida (misma para app y API: mismo despliegue).
fetch('/health').then(r => r.json()).then(h => { state.appVersion = h.version ?? null; }).catch(() => {});

/** Identificador estable del dispositivo para /sync/push. */
const deviceId = () => {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
        id = uuidv7();
        localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
};

// ------------------------------------------------------------------ API

class ApiError extends Error {
    constructor(payload, status) {
        super(payload?.error ?? 'Error');
        this.status = status;
        this.code = payload?.code;
        this.fields = payload?.fields;
    }
}

/**
 * Llamada HTTP. Con `sync`, un fallo de red encola la operación en el motor
 * local-first y devuelve `{ queued: true }` en vez de romper la UI. Los GET
 * conocidos se sirven desde la caché de lectura cuando no hay red.
 */
async function api(path, { method = 'GET', body, sync = null } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (state.token) headers.authorization = `Bearer ${state.token}`;
    if (state.orgId) headers['x-org-id'] = state.orgId;
    let res;
    try {
        res = await fetch(`/api/obd2-garage${path}`, {
            method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
        });
    } catch (error) {
        if (method === 'GET' && state.cache) {
            const cached = await readOffline(path);
            if (cached !== null) return cached;
        }
        if (sync && state.engine) {
            state.engine.enqueue(sync);
            toast('Sin conexión: guardado en la cola local');
            return { queued: true };
        }
        throw new Error('Sin conexión con el servidor');
    }
    const text = await res.text();
    const payload = text ? JSON.parse(text) : null;
    if (!res.ok) {
        if (res.status === 401) logout();
        throw new ApiError(payload, res.status);
    }
    // Respuestas reutilizables sin red: catálogos y métricas por vehículo.
    if (method === 'GET' && state.cache) {
        if (path === '/catalogs/fuel-types') await state.cache.putComputed('catalogs.fuel', payload);
        else if (path === '/catalogs/maintenance-types') await state.cache.putComputed('catalogs.maintenance', payload);
        else if (/^\/vehicles\/[\w-]+\/metrics$/.test(path)) {
            await state.cache.putComputed(`metrics.${path.split('/')[2]}`, payload);
        }
    }
    // Toda mutación exitosa cambia change_log en el servidor: un instante
    // después traemos el pull para proyectarlo en la caché local.
    if (method !== 'GET' && res.ok) scheduleCacheRefresh();
    return payload;
}

let cacheRefreshTimer = null;
function scheduleCacheRefresh(delay = 400) {
    if (!state.cache || !state.online) return;
    clearTimeout(cacheRefreshTimer);
    cacheRefreshTimer = setTimeout(() => refreshCache(), delay);
}

/**
 * GET binario (adjuntos) con la misma autenticación. La descarga no pasa por
 * la caché de lectura: un adjunto no cambia y siempre se pide al servidor.
 */
async function apiBlob(path) {
    const headers = {};
    if (state.token) headers.authorization = `Bearer ${state.token}`;
    if (state.orgId) headers['x-org-id'] = state.orgId;
    let res;
    try {
        res = await fetch(`/api/obd2-garage${path}`, { headers });
    } catch {
        throw new Error('Sin conexión con el servidor');
    }
    if (!res.ok) {
        const text = await res.text();
        let payload = null;
        try { payload = text ? JSON.parse(text) : null; } catch { /* respuesta no JSON */ }
        if (res.status === 401) logout();
        throw new ApiError(payload ?? { error: 'No se pudo descargar el archivo' }, res.status);
    }
    const disposition = res.headers.get('content-disposition') ?? '';
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
    return { blob: await res.blob(), filename };
}

// ------------------------------------------------------------------ lecturas sin red

/**
 * Reconstruye la respuesta de un GET desde la caché de lectura. Devuelve
 * `null` si la ruta no tiene equivalente local (y la llamada debe fallar).
 * Las formas de respuesta replican las del servidor (docs §8).
 */
async function readOffline(path) {
    if (!state.cache) return null;
    const [route, query = ''] = path.split('?');
    const params = new URLSearchParams(query);
    const limit = Number(params.get('limit')) || 50;
    const vehicleId = params.get('vehicle');

    if (route === '/vehicles') {
        const q = (params.get('q') ?? '').toLowerCase();
        let rows = await state.cache.list('vehicle', { sortBy: 'updatedAt', limit: 200 });
        if (q) rows = rows.filter(v => [v.plate, v.vin, v.make, v.model]
            .some(f => String(f ?? '').toLowerCase().includes(q)));
        return { items: rows, total: rows.length };
    }
    const vehicleMatch = route.match(/^\/vehicles\/([\w-]+)$/);
    if (vehicleMatch) {
        const vehicle = await state.cache.get('vehicle', vehicleMatch[1]);
        return vehicle ? { vehicle } : null;
    }
    if (/^\/vehicles\/[\w-]+\/timeline$/.test(route)) {
        return { items: await offlineTimeline(route.split('/')[2], limit) };
    }
    if (/^\/vehicles\/[\w-]+\/metrics$/.test(route)) {
        const id = route.split('/')[2];
        // Recalcular desde las stores es más fresco que el último blob
        // guardado (las stores se actualizan con cada pull).
        if (await state.cache.get('vehicle', id)) {
            return { metrics: await offlineMetrics(id) };
        }
        return await state.cache.getComputed(`metrics.${id}`);
    }
    const costRoutes = {
        '/fuel-entries': ['fuel_entry', 'filledAt'],
        '/expenses': ['expense', 'incurredAt'],
        '/maintenance-plans': ['maintenance_plan', 'updatedAt'],
        '/maintenance-records': ['maintenance_record', 'performedAt'],
    };
    if (costRoutes[route] && vehicleId) {
        const [entity, sortBy] = costRoutes[route];
        const items = await state.cache.list(entity, { filter: { vehicleId }, sortBy, limit });
        return { items };
    }
    if (route === '/catalogs/fuel-types') {
        return await state.cache.getComputed('catalogs.fuel');
    }
    if (route === '/catalogs/maintenance-types') {
        return await state.cache.getComputed('catalogs.maintenance');
    }
    return null;
}

/** Línea de tiempo unificada desde las stores (misma forma que el servidor). */
async function offlineTimeline(vehicleId, limit = 50) {
    const rows = [];
    const push = async (entity, kind, map) => {
        for (const row of await state.cache.list(entity, { filter: { vehicleId }, sortBy: 'createdAt', direction: 'asc' })) {
            rows.push({ kind, id: row.id, ...map(row) });
        }
    };
    await push('fuel_entry', 'fuel', r => ({
        occurredAt: r.filledAt, odometerM: r.odometerM, amountCents: r.totalCents,
        currency: r.currency, volumeMl: r.volumeMl, label: null, detail: r.station,
    }));
    await push('expense', 'expense', r => ({
        occurredAt: r.incurredAt, odometerM: r.odometerM, amountCents: r.amountCents,
        currency: r.currency, volumeMl: null, label: r.category, detail: r.vendor,
    }));
    await push('maintenance_record', 'maintenance', r => ({
        occurredAt: r.performedAt, odometerM: r.odometerM, amountCents: r.totalCents,
        currency: r.currency, volumeMl: null, label: 'Mantenimiento', detail: r.vendor,
    }));
    rows.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1
        : String(a.id) < String(b.id) ? -1 : 1));
    return rows.slice(0, limit);
}

/** Métricas recalculadas en el cliente (misma forma que el servidor). */
async function offlineMetrics(vehicleId) {
    const [fuel, expenses, records, plans, vehicle] = await Promise.all([
        state.cache.list('fuel_entry', { filter: { vehicleId }, sortBy: 'filledAt', direction: 'asc' }),
        state.cache.list('expense', { filter: { vehicleId } }),
        state.cache.list('maintenance_record', { filter: { vehicleId } }),
        state.cache.list('maintenance_plan', { filter: { vehicleId } }),
        state.cache.get('vehicle', vehicleId),
    ]);

    const byCurrency = (pick) => {
        const map = new Map();
        for (const list of [fuel, expenses, records]) {
            for (const row of list) {
                const key = row.currency ?? '—';
                map.set(key, (map.get(key) ?? 0) + Number(pick(row) ?? 0));
            }
        }
        return [...map.keys()].sort().map(currency => {
            const fuelCents = fuel.filter(r => (r.currency ?? '—') === currency)
                .reduce((sum, r) => sum + Number(r.totalCents ?? 0), 0);
            const expenseCents = expenses.filter(r => (r.currency ?? '—') === currency)
                .reduce((sum, r) => sum + Number(r.amountCents ?? 0), 0);
            const maintenanceCents = records.filter(r => (r.currency ?? '—') === currency)
                .reduce((sum, r) => sum + Number(r.totalCents ?? 0), 0);
            return { currency, fuelCents, expenseCents, maintenanceCents, totalCents: fuelCents + expenseCents + maintenanceCents };
        });
    };

    // Consumo entre llenados completos (mismo criterio que el servidor).
    const fulls = fuel.filter(r => r.isFull === true);
    let consumption = null;
    if (fulls.length >= 2) {
        const first = fulls[0];
        const last = fulls[fulls.length - 1];
        const distanceM = Number(last.odometerM) - Number(first.odometerM);
        const litersAfterFirst = fuel
            .filter(r => r.filledAt > first.filledAt
                || (r.filledAt === first.filledAt && Number(r.odometerM) > Number(first.odometerM)))
            .reduce((sum, r) => sum + Number(r.volumeMl ?? 0), 0) / 1000;
        if (distanceM > 0 && litersAfterFirst > 0) {
            consumption = {
                distanceM,
                liters: Number(litersAfterFirst.toFixed(3)),
                litersPer100km: Number((litersAfterFirst / (distanceM / 1000) * 100).toFixed(2)),
            };
        }
    }

    // Próximos servicios: planes vencidos o por vencer (30 días / 1000 km).
    const nowMs = Date.now();
    const lookaheadDays = 30;
    const lookaheadKm = 1000;
    const upcoming = plans.filter(p => (p.active ?? true) && (
        (p.nextDueM != null && vehicle?.odometerCurrentM != null
            && p.nextDueM <= vehicle.odometerCurrentM + lookaheadKm)
        || (p.nextDueAt != null && Date.parse(p.nextDueAt) <= nowMs + lookaheadDays * 86400000)
    ));

    return {
        totals: byCurrency(r => r.totalCents ?? r.amountCents),
        fuel: {
            count: fuel.length,
            fullFillups: fulls.length,
            volumeMl: fuel.reduce((sum, r) => sum + Number(r.volumeMl ?? 0), 0),
            consumption,
        },
        expenseCount: expenses.length,
        maintenanceCount: records.length,
        upcoming,
    };
}

const toast = (message, bad = false) => {
    const el = $('#toast');
    el.textContent = message;
    el.classList.toggle('bad', bad);
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, 2600);
};

const banner = (message) => {
    const el = $('#banner');
    if (!message) { el.hidden = true; return; }
    el.textContent = message;
    el.hidden = false;
};

// ------------------------------------------------------------------ sesión

function logout() {
    state.token = null; state.orgId = null; state.user = null; state.role = null;
    state.engine = null; state.syncAdapter = null;
    state.cache = null; state.cacheReady = false; state.lastSyncedAt = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ORG_KEY);
    renderAuth();
}

async function afterLogin() {
    const me = await api('/auth/me');
    state.user = me.user;
    state.memberships = me.memberships;
    if (me.memberships.length > 1 && !me.memberships.some(m => m.orgId === state.orgId)) {
        state.orgId = null;
    }
    if (state.orgId) return enterApp();
    // Elegir organización cuando hay varias.
    $('#login-error').hidden = true;
    $('#org-picker').hidden = false;
    const list = $('#org-list');
    list.innerHTML = me.memberships.map(m => `
        <li><button data-org="${esc(m.orgId)}" data-role="${esc(m.role)}">
            ${esc(m.orgName)} <span class="tag">${esc(m.role)}</span>
        </button></li>`).join('');
}

async function enterApp() {
    localStorage.setItem(ORG_KEY, state.orgId);
    const me = await api('/auth/me');
    state.role = me.memberships.find(m => m.orgId === state.orgId)?.role ?? me.memberships[0]?.role;
    $('#org-name').textContent = me.memberships.find(m => m.orgId === state.orgId)?.orgName ?? '';
    $('#user-name').textContent = state.user.name || state.user.email;
    $('#user-role').textContent = state.role ?? '';
    document.querySelectorAll('[data-cap]').forEach(el => {
        el.hidden = !can(el.dataset.cap);
    });
    $('#screen-auth').hidden = true;
    $('#screen-app').hidden = false;
    // Datos de sesión para poder arrancar sin red en la próxima visita.
    localStorage.setItem(SESSION_KEY, JSON.stringify({
        email: state.user.email,
        name: state.user.name ?? '',
        role: state.role,
        orgName: me.memberships.find(m => m.orgId === state.orgId)?.orgName ?? '',
    }));

    state.caches.fuelTypes = [];
    state.caches.maintenanceTypes = [];
    try {
        state.caches.fuelTypes = (await api('/catalogs/fuel-types')).items;
        state.caches.maintenanceTypes = (await api('/catalogs/maintenance-types')).items;
    } catch { /* offline: readOffline las sirve desde la caché en cada vista */ }

    await setupLocalFirst();
    updateSyncBadge();
    flushSync({ silent: true });
    refreshCache();
    route();
}

/**
 * Motor de sincronización + caché de lectura de la organización activa.
 * Compartido por el arranque normal y el arranque sin red.
 */
async function setupLocalFirst() {
    // Motor: cola en localStorage, cursor propio y reintentos (docs §7.5).
    state.syncAdapter = localStorageAdapter(localStorage, { key: `shop.sync.${state.orgId}` });
    state.engine = createSyncEngine({
        adapter: state.syncAdapter,
        transport: {
            push: (batch) => api('/sync/push', { method: 'POST', body: batch }),
            pull: (since, limit) => api(`/sync/pull?since=${since}&limit=${limit}`),
        },
        deviceId: deviceId(),
        onEvent: onSyncEvent,
        // Cada cambio del pull se proyecta en la caché de lectura (IndexedDB).
        onApply: (change) => state.cache ? state.cache.apply(change) : undefined,
    });

    // Caché de lectura por organización; si IndexedDB falla, la app sigue
    // funcionando en línea (solo pierde las lecturas sin conexión).
    try {
        state.cache = createReadCache({
            adapter: idbCacheAdapter({ name: `shop.cache.v1.${state.orgId}` }),
        });
        state.lastSyncedAt = await state.cache.getMeta('syncedAt', null);
        await alignCursors();
        state.cacheReady = true;
    } catch {
        state.cache = null;
        state.cacheReady = false;
    }
}

/** Arranque sin red: sesión y rol guardados, datos desde la caché local. */
async function enterOffline() {
    let session = null;
    try { session = JSON.parse(localStorage.getItem(SESSION_KEY)) ?? null; } catch { session = null; }
    if (!session?.role) { renderAuth(); banner('Sin conexión: inicia sesión cuando tengas red'); return; }

    state.user = { email: session.email, name: session.name };
    state.role = session.role;
    $('#org-name').textContent = session.orgName ?? '';
    $('#user-name').textContent = state.user.name || state.user.email;
    $('#user-role').textContent = state.role ?? '';
    document.querySelectorAll('[data-cap]').forEach(el => {
        el.hidden = !can(el.dataset.cap);
    });
    $('#screen-auth').hidden = true;
    $('#screen-app').hidden = false;

    state.caches.fuelTypes = [];
    state.caches.maintenanceTypes = [];
    await setupLocalFirst();
    // Los catálogos de la caché alimentan los formularios de esta sesión.
    const [fuel, maintenance] = await Promise.all([
        readOffline('/catalogs/fuel-types').catch(() => null),
        readOffline('/catalogs/maintenance-types').catch(() => null),
    ]);
    state.caches.fuelTypes = fuel?.items ?? [];
    state.caches.maintenanceTypes = maintenance?.items ?? [];

    updateSyncBadge();
    toast('Sin conexión: mostrando los datos guardados en este dispositivo', true);
    route();
}

/**
 * El cursor local debe decir "última seq aplicada a la caché". Si difiere del
 * del motor (una store se limpió, o localStorage se vació), se retrocede al
 * menor: reaplicar es idempotente y reconstruye lo que falte.
 */
async function alignCursors() {
    const cacheCursor = await state.cache.getCursor();
    const engineCursor = state.engine.status().cursor;
    if (cacheCursor !== engineCursor) {
        state.syncAdapter.setMeta('cursor', Math.min(cacheCursor, engineCursor));
    }
}

/**
 * Aplica /sync/pull página a página hasta alcanzar al servidor. Idempotente:
 * se puede llamar tras cada flush o al volver a primer plano.
 */
async function refreshCache() {
    if (!state.engine || !state.online || !state.cache) return;
    try {
        for (let page = 0; page < 400; page++) {
            const res = await state.engine.pull({ limit: 500 });
            if (!res?.items?.length) break;
        }
        const cursor = state.engine.status().cursor;
        await state.cache.setCursor(cursor);
        state.lastSyncedAt = new Date().toISOString();
        await state.cache.setMeta('syncedAt', state.lastSyncedAt);
        state.cacheReady = true;
    } catch { /* sin red: se reintenta en el próximo flush/visibility */ }
    updateSyncBadge();
}

// ------------------------------------------------------------------ sincronización

function onSyncEvent(event) {
    updateSyncBadge();
    if (event.type === 'conflict') {
        toast('Conflicto: el servidor tiene la versión más reciente del registro', true);
    } else if (event.type === 'rejected') {
        toast(`Cambio rechazado por el servidor: ${event.reason ?? 'ver los datos'}`, true);
    }
}

function updateSyncBadge() {
    const el = $('#sync-state');
    if (!el) return;
    if (!state.engine) { el.hidden = true; return; }
    const { pending } = state.engine.status();
    const lastSync = state.lastSyncedAt
        ? `última sincronización ${new Date(state.lastSyncedAt).toLocaleString('es')}` : '';
    el.hidden = false;
    el.classList.toggle('offline', !state.online);
    if (!state.online) {
        el.textContent = 'Sin conexión';
        el.title = `${pending ? `${pending} cambio(s) en cola · ` : ''}${lastSync || 'sin datos guardados'}`;
    } else if (pending > 0) {
        el.textContent = `${pending} pendiente${pending === 1 ? '' : 's'}`;
        el.title = 'Cambios guardados localmente; se envían al recuperar conexión';
    } else {
        el.textContent = 'Sincronizado';
        el.title = lastSync;
    }
}

/** Vacía la cola y actualiza la caché de lectura con el pull. */
async function flushSync({ silent = false } = {}) {
    if (!state.engine || !state.online) { updateSyncBadge(); return; }
    try {
        const before = state.engine.pending();
        const res = await state.engine.flush({ force: true });
        await refreshCache();
        if (!silent && res.flushed > 0) {
            toast(`Sincronizados ${res.flushed} cambio(s)`);
            route();
        } else if (res.flushed === 0 && before > 0 && !silent) {
            toast('Aún no se pudieron enviar los cambios', true);
        }
    } catch (error) {
        if (!silent) toast(describeError(error), true);
    } finally {
        updateSyncBadge();
    }
}

window.addEventListener('online', () => { state.online = true; updateSyncBadge(); flushSync(); });
window.addEventListener('offline', () => { state.online = false; updateSyncBadge(); });
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !$('#screen-app').hidden) flushSync({ silent: true });
});

/** Capacidades mínimas del rol para ocultar acciones (el servidor decide igual). */
// Copia de la matriz de `@obd2/shop-core` §3.2 SOLO para ocultar acciones;
// el servidor vuelve a comprobar cada capacidad. Mantener en sincronía.
const ROLE_CAPS = {
    owner: ['vehicle.create', 'vehicle.update', 'vehicle.archive', 'cost.write', 'catalog.manage', 'member.read', 'member.manage', 'org.update', 'location.read', 'dtc.write', 'recording.write', 'attachment.write', 'audit.read', 'purge'],
    admin: ['vehicle.create', 'vehicle.update', 'vehicle.archive', 'cost.write', 'catalog.manage', 'member.read', 'member.manage', 'org.update', 'location.read', 'dtc.write', 'recording.write', 'attachment.write', 'audit.read', 'purge'],
    technician: ['vehicle.create', 'vehicle.update', 'cost.write', 'location.read', 'dtc.write', 'recording.write', 'attachment.write'],
    reception: ['vehicle.create', 'location.read'],
    customer: ['location.read'],
};
const can = (cap) => (ROLE_CAPS[state.role] ?? []).includes(cap);

// ------------------------------------------------------------------ vistas

function renderAuth() {
    $('#screen-app').hidden = true;
    $('#screen-auth').hidden = false;
    $('#org-picker').hidden = true;
    $('#login-error').hidden = true;
    $('#form-login').reset();
}

function vehicleRow(v) {
    return `
    <tr>
      <td><a href="#/vehicles/${esc(v.id)}"><strong>${esc(v.plate || 'Sin placa')}</strong></a>
          <div class="muted">${esc([v.make, v.model, v.year].filter(Boolean).join(' · ') || '—')}</div></td>
      <td>${esc(v.homeLocationName ?? '—')}</td>
      <td class="num">${fmtKm(v.odometerCurrentM)}</td>
      <td><span class="tag ${v.status === 'archived' ? 'archived' : ''}">${esc(v.status)}</span></td>
    </tr>`;
}

async function viewVehicles() {
    const q = $('#view').dataset.q ?? '';
    const loc = $('#view').dataset.location ?? '';
    // Cargar ubicaciones para el filtro
    const locations = can('location.read') ? (await api('/locations').catch(() => ({ items: [] }))).items : [];
    const locationOpts = locations.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (loc) params.set('location', loc);
    if (params.toString()) params.set('count', '1');
    const data = await api(`/vehicles?${params.toString()}`);
    $('#view').innerHTML = `
    <div class="card">
      <div class="search-bar">
        <input id="vehicle-search" placeholder="Buscar placa, VIN, marca o modelo…" value="${esc(q)}">
        ${locationOpts ? `<select id="vehicle-location-filter"><option value="">Todas las ubicaciones</option>${locationOpts}</select>` : ''}
        ${can('vehicle.create') ? '<button class="primary" id="new-vehicle">+ Vehículo</button>' : ''}
      </div>
      ${data.items.length ? `
      <table>
        <thead><tr><th>Vehículo</th><th>Ubicación</th><th class="num">Odómetro</th><th>Estado</th></tr></thead>
        <tbody>${data.items.map(vehicleRow).join('')}</tbody>
      </table>
      <p class="muted">${data.total} vehículo(s)</p>` : '<p class="empty">Sin vehículos todavía.</p>'}
      <details class="form-box" id="vehicle-form-box" ${q === '' && !data.items.length ? 'open' : ''}>
        <summary>Alta de vehículo</summary>
        <form id="form-vehicle" class="inline">
          <label>Placa<input name="plate" maxlength="20"></label>
          <label>Marca<input name="make" maxlength="60"></label>
          <label>Modelo<input name="model" maxlength="80"></label>
          <label>Año<input name="year" type="number" min="1886" max="2100"></label>
          <label>VIN<input name="vin" maxlength="17"></label>
          <label>Odómetro (m)<input name="odometerCurrentM" type="number" min="0"></label>
          <label>Moneda<input name="currency" value="USD" maxlength="3"></label>
          <label>Ubicación<select name="homeLocationId">
            <option value="">—</option>
            ${locationOpts}
          </select></label>
          <label>Notas<input name="notes" maxlength="200"></label>
          <button class="primary">Guardar</button>
        </form>
      </details>
    </div>`;

    $('#vehicle-search').addEventListener('change', (e) => {
        $('#view').dataset.q = e.target.value.trim();
        route();
    });
    $('#vehicle-location-filter')?.addEventListener('change', (e) => {
        $('#view').dataset.location = e.target.value;
        route();
    });
    $('#new-vehicle')?.addEventListener('click', () => { $('#vehicle-form-box').open = true; });
    $('#form-vehicle').addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = new FormData(e.target);
        const body = Object.fromEntries([...form].filter(([, v]) => String(v).trim() !== ''));
        const localId = uuidv7();
        body.id = localId; // el REST lo ignora; el push offline lo usa
        try {
            const res = await api('/vehicles', {
                method: 'POST', body,
                sync: { entity: 'vehicle', op: 'upsert', id: localId, data: body },
            });
            if (res.queued) { location.hash = '#/vehicles'; return; }
            toast('Vehículo creado');
            location.hash = `#/vehicles/${res.vehicle.id}`;
        } catch (err) {
            banner(describeError(err));
        }
    });
}

function describeError(err) {
    const fields = err.fields && typeof err.fields === 'object'
        ? ' ' + Object.entries(err.fields).map(([k, v]) => `${k}: ${v}`).join(' · ') : '';
    return `${err.message}${fields}`;
}

function metricCard(label, value) {
    return `<div class="metric"><div class="value">${value}</div><div class="label">${esc(label)}</div></div>`;
}

function timelineTable(items) {
    if (!items.length) return '<p class="empty">Sin movimientos todavía.</p>';
    return `
    <table>
      <thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th class="num">Odómetro</th><th class="num">Monto</th></tr></thead>
      <tbody>
        ${items.map(i => `
        <tr>
          <td>${fmtDate(i.occurredAt)}</td>
          <td><span class="tag">${esc(kindLabel[i.kind] ?? i.kind)}</span></td>
          <td>${esc(i.label || i.detail || '—')}</td>
          <td class="num">${fmtKm(i.odometerM)}</td>
          <td class="num">${fmtMoney(i.amountCents, i.currency)}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;
}

const kindLabel = { fuel: 'Combustible', expense: 'Gasto', maintenance: 'Mantenimiento' };

// ------------------------------------------------------------------ vinculación (docs §7.6)

const PERM_LABELS = {
    fuel: 'Combustible', expenses: 'Gastos', maintenance: 'Mantenimiento',
    dtc: 'DTC', recordings: 'Grabaciones', attachments: 'Adjuntos',
};
const permsText = (permissions) => Object.entries(permissions ?? {})
    .filter(([, on]) => on)
    .map(([key]) => PERM_LABELS[key] ?? key).join(', ') || 'nada autorizado';

const LINK_STATUS_LABEL = { pending: 'pendiente', active: 'activo', revoked: 'revocado' };

/** Tarjeta de emparejamiento: código + QR + vínculos del vehículo. */
// ---------------------------------------------------------- diagnóstico (docs §8.6)

const SEVERITY_LABEL = { info: 'info', warning: 'aviso', critical: 'crítica' };
const ANOMALY_STATUS_LABEL = { open: 'abierta', acknowledged: 'reconocida', closed: 'cerrada' };

const dtcCodes = (codes) => (codes ?? [])
    .map(c => typeof c === 'string' ? c : c.code)
    .filter(Boolean)
    .map(c => `<span class="tag">${esc(c)}</span>`)
    .join(' ') || '<span class="muted">—</span>';

/** Historial de códigos, anomalías y grabaciones del vehículo. */
function diagnosticsCards({ dtc, anomalies, recordings }) {
    const dtcRows = dtc.items.map(e => `
      <tr>
        <td>${fmtDate(e.readAt)}</td>
        <td>${dtcCodes(e.codes)}</td>
        <td>${e.milStatus === 'on' ? '<span class="tag bad">MIL</span>' : '<span class="muted">—</span>'}</td>
        <td>${e.cleared ? 'borrados' : ''}</td>
        <td class="muted">${e.source === 'personal' ? 'app cliente' : 'taller'}</td>
      </tr>`).join('');

    const anomalyRows = anomalies.items.map(a => `
      <tr>
        <td>${fmtDate(a.detectedAt)}</td>
        <td>${esc(a.kind)}</td>
        <td><span class="tag ${a.severity === 'critical' ? 'bad' : ''}">${esc(SEVERITY_LABEL[a.severity] ?? a.severity)}</span></td>
        <td>${esc(ANOMALY_STATUS_LABEL[a.status] ?? a.status)}</td>
        <td class="row-actions">${a.status !== 'closed' && can('dtc.write')
            ? `<button class="ghost small" data-ack-anomaly="${esc(a.id)}" data-status="${a.status === 'open' ? 'acknowledged' : 'closed'}">${a.status === 'open' ? 'Reconocer' : 'Cerrar'}</button>`
            : ''}</td>
      </tr>`).join('');

    const recordingRows = recordings.items.map(r => `
      <tr>
        <td>${fmtDate(r.startedAt)}</td>
        <td>${r.endedAt ? fmtDate(r.endedAt) : '<span class="tag">en curso</span>'}</td>
        <td>${r.chunkCount} bloques · ${r.totalSamples} muestras</td>
        <td class="muted">${r.source === 'personal' ? 'app cliente' : 'taller'}${r.expiresAt ? ` · caduca ${fmtDate(r.expiresAt)}` : ''}</td>
      </tr>`).join('');

    const empty = (text) => `<p class="muted">${text}</p>`;
    return `
    <div class="card" id="card-diagnostics">
      <h2>Diagnóstico</h2>
      <h3>Historial de códigos (${dtc.items.length})</h3>
      ${dtc.items.length ? `<table>
        <thead><tr><th>Lectura</th><th>Códigos</th><th>MIL</th><th></th><th>Origen</th></tr></thead>
        <tbody>${dtcRows}</tbody></table>` : empty('Sin lecturas registradas.')}
      <h3 style="margin-top:16px">Anomalías (${anomalies.items.length})</h3>
      ${anomalies.items.length ? `<table>
        <thead><tr><th>Detectada</th><th>Tipo</th><th>Gravedad</th><th>Estado</th><th></th></tr></thead>
        <tbody>${anomalyRows}</tbody></table>` : empty('Sin anomalías registradas.')}
      <h3 style="margin-top:16px">Grabaciones (${recordings.items.length})</h3>
      ${recordings.items.length ? `<table>
        <thead><tr><th>Inicio</th><th>Fin</th><th>Contenido</th><th></th></tr></thead>
        <tbody>${recordingRows}</tbody></table>` : empty('Sin grabaciones subidas.')}
    </div>`;
}

function bindDiagnostics() {
    document.querySelectorAll('[data-ack-anomaly]').forEach(btn => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
            await api(`/anomalies/${btn.dataset.ackAnomaly}`, {
                method: 'PATCH', body: { status: btn.dataset.status },
            });
            route();
        } catch (err) {
            btn.disabled = false;
            banner(describeError(err));
        }
    }));
}

// ------------------------------------------------------------ adjuntos (docs §8.7)

const ATTACHMENT_KIND_LABEL = {
    photo: 'Foto', invoice: 'Factura', document: 'Documento', other: 'Otro',
};
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const TARGET_IMAGE_BYTES = 1.5 * 1024 * 1024;
const MAX_IMAGE_SIDE = 1800;
const attachmentUrls = new Map();

const fmtBytes = (bytes) => {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};
const attachmentExt = (mime) => ({
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif',
    'application/pdf': 'pdf',
}[mime] ?? 'bin');

const canDeleteAttachment = (attachment) => can('attachment.write')
    && (['owner', 'admin'].includes(state.role) || attachment.createdBy === state.user?.id);

const blobToBase64 = async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
};

const loadImage = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = url;
});

/** Reduce fotos grandes a JPEG ≤ 1,5 MB antes de subirlas (docs §4.7). */
async function compressImage(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = await loadImage(url);
        const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
        canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
        const ctx2d = canvas.getContext('2d');
        ctx2d.fillStyle = '#fff';
        ctx2d.fillRect(0, 0, canvas.width, canvas.height);
        ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
        let quality = 0.82;
        let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        while (blob && blob.size > TARGET_IMAGE_BYTES && quality > 0.5) {
            quality -= 0.1;
            blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        }
        if (!blob) throw new Error('No se pudo procesar la imagen');
        return { blob, mime: 'image/jpeg' };
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** Archivo del `<input type=file>` → { mime, data } listo para el servidor. */
async function prepareAttachment(file) {
    if (!file || !file.size) return null;
    if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('El adjunto supera 5 MB');
    if (file.type.startsWith('image/')) {
        try {
            const { blob, mime } = await compressImage(file);
            return { mime, data: await blobToBase64(blob), size: blob.size };
        } catch { /* formatos que el canvas no lee (p. ej. HEIC) se envían tal cual */ }
    }
    return { mime: file.type || 'application/octet-stream', data: await blobToBase64(file), size: file.size };
}

async function uploadAttachment(file, { vehicleId, entity = 'vehicle', entityId = null, kind = 'photo' }) {
    const prepared = await prepareAttachment(file);
    if (!prepared) return null;
    const { attachment } = await api('/attachments', {
        method: 'POST',
        body: { vehicleId, entity, entityId, kind, mime: prepared.mime, data: prepared.data },
    });
    return attachment;
}

/** Adjunta el archivo opcional de un formulario; nunca hace fallar el alta. */
async function attachOptional(form, vehicleId, { entity, entityId, kind = 'invoice' }) {
    const file = form.querySelector('input[name=attachment]')?.files?.[0];
    if (!file) return null;
    try {
        const attachment = await uploadAttachment(file, { vehicleId, entity, entityId, kind });
        if (attachment) toast('Adjunto guardado');
        return attachment;
    } catch (err) {
        banner(`Adjunto no subido: ${describeError(err)}`);
        return null;
    }
}

const attachmentGallery = (attachments) => {
    if (!attachments.items.length) return '<p class="empty">Sin fotos ni facturas.</p>';
    return `<div class="attachment-grid">${attachments.items.map(a => `
      <figure class="attachment" data-attachment="${esc(a.id)}">
        ${a.mime.startsWith('image/')
            ? `<img alt="${esc(ATTACHMENT_KIND_LABEL[a.kind] ?? a.kind)}" data-attachment-thumb="${esc(a.id)}">`
            : `<div class="attachment-file">${esc(attachmentExt(a.mime).toUpperCase())}</div>`}
        <figcaption>
          <span><strong>${esc(ATTACHMENT_KIND_LABEL[a.kind] ?? a.kind)}</strong> · ${fmtBytes(a.sizeBytes)}</span>
          <span class="row-actions">
            <button class="ghost small" data-attachment-download="${esc(a.id)}"
              data-filename="${esc(`${a.entity}-${a.id}.${attachmentExt(a.mime)}`)}">Descargar</button>
            ${canDeleteAttachment(a) ? `<button class="ghost small" data-del-attachment="${esc(a.id)}">✕</button>` : ''}
          </span>
        </figcaption>
      </figure>`).join('')}</div>`;
};

const attachmentsCard = (vehicleId, attachments) => `
  <div class="card" id="card-attachments" data-vehicle="${esc(vehicleId)}">
    <h2>Adjuntos (${attachments.items.length})</h2>
    <p class="muted">Fotos de factura y documentos del vehículo. Se guardan en la base del taller;
      las imágenes se reducen a 1,5 MB antes de subirlas (máximo 5 MB).</p>
    ${attachmentGallery(attachments)}
    ${can('attachment.write') ? `
    <details class="form-box">
      <summary>Subir adjunto</summary>
      <form id="form-attachment" data-vehicle="${esc(vehicleId)}" class="inline">
        <label>Tipo<select name="kind">
          <option value="invoice">Factura</option>
          <option value="photo">Foto</option>
          <option value="document">Documento</option>
          <option value="other">Otro</option>
        </select></label>
        <label>Archivo<input type="file" name="file" accept="image/*,application/pdf" required></label>
        <button class="primary">Subir</button>
      </form>
    </details>` : ''}
  </div>`;

async function attachmentObjectUrl(id) {
    if (attachmentUrls.has(id)) return attachmentUrls.get(id);
    const { blob } = await apiBlob(`/attachments/${id}`);
    const url = URL.createObjectURL(blob);
    attachmentUrls.set(id, url);
    return url;
}

function bindAttachments(vehicleId) {
    const card = $('#card-attachments');
    if (!card) return;
    card.querySelectorAll('[data-attachment-thumb]').forEach(async (img) => {
        try { img.src = await attachmentObjectUrl(img.dataset.attachmentThumb); } catch { /* queda el hueco */ }
    });
    card.querySelectorAll('[data-attachment-download]').forEach(btn => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
            const { blob, filename } = await apiBlob(`/attachments/${btn.dataset.attachmentDownload}`);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename || btn.dataset.filename || 'adjunto';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch (err) { banner(describeError(err)); }
        btn.disabled = false;
    }));
    card.querySelectorAll('[data-del-attachment]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('¿Borrar el adjunto? La acción queda auditada.')) return;
        try {
            await api(`/attachments/${btn.dataset.delAttachment}`, { method: 'DELETE' });
            const url = attachmentUrls.get(btn.dataset.delAttachment);
            if (url) { URL.revokeObjectURL(url); attachmentUrls.delete(btn.dataset.delAttachment); }
            toast('Adjunto borrado');
            route();
        } catch (err) { banner(describeError(err)); }
    }));
    const form = $('#form-attachment');
    form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const button = form.querySelector('button');
        button.disabled = true;
        try {
            await uploadAttachment(form.querySelector('input[name=file]').files[0], {
                vehicleId, kind: form.querySelector('select[name=kind]').value,
            });
            toast('Adjunto subido');
            route();
        } catch (err) {
            banner(describeError(err));
            button.disabled = false;
        }
    });
}

function pairingCard(vehicleId, linksData) {
    const links = linksData.items ?? [];
    const version = state.appVersion ? `<span class="tag">app v${esc(state.appVersion)}</span>` : '';
    return `
    <div class="card" id="card-pairing" data-vehicle="${esc(vehicleId)}">
      <h2>Vinculación con la app del cliente ${version}</h2>
      <p class="muted">Genera un código de 8 caracteres (caduca en 10 minutos, un solo uso) y compártelo
        como QR o por teléfono. El cliente elige qué autoriza subir.</p>
      ${can('vehicle.update') ? `
      <button class="primary small" id="pairing-generate">Generar código de emparejamiento</button>
      <div id="pairing-result" style="margin-top:12px"></div>` : ''}
      ${links.length ? `
      <h3 style="margin-top:16px">Vínculos</h3>
      <table>
        <thead><tr><th>Estado</th><th>Permisos</th><th>Aceptado</th><th></th></tr></thead>
        <tbody>
          ${links.map(l => `
          <tr>
            <td><span class="tag ${l.status === 'active' ? '' : l.status === 'pending' ? '' : 'archived'}">${LINK_STATUS_LABEL[l.status] ?? esc(l.status)}</span></td>
            <td class="muted">${esc(permsText(l.permissions))}</td>
            <td>${fmtDate(l.acceptedAt)}</td>
            <td class="row-actions">${can('vehicle.archive') && l.status !== 'revoked'
                ? `<button class="ghost small" data-revoke-link="${esc(l.id)}">✕</button>` : ''}</td>
          </tr>`).join('')}
        </tbody>
      </table>` : ''}
    </div>`;
}

function bindPairing(vehicleId) {
    const card = $('#card-pairing');
    if (!card) return;

    $('#pairing-generate')?.addEventListener('click', async () => {
        const btn = $('#pairing-generate');
        btn.disabled = true;
        try {
            const res = await api(`/vehicles/${vehicleId}/pairing-code`, { method: 'POST' });
            const url = `${PERSONAL_APP_URL}?vinculo=${res.code}&servidor=${encodeURIComponent(location.origin)}`;
            const minutes = Math.max(1, Math.round((Date.parse(res.expiresAt) - Date.now()) / 60000));
            $('#pairing-result').innerHTML = `
            <div class="grid cols-2">
              <div style="text-align:center">${qrSvg(url, { scale: 4, border: 2, className: 'qr' })}</div>
              <div>
                <p class="muted">Código para la app del cliente:</p>
                <p id="pairing-code" style="font-size:28px;font-weight:700;letter-spacing:4px">${esc(res.code)}</p>
                <p class="muted">Caduca en ${minutes} min y es de un solo uso. El QR abre la PWA personal
                  con el código y este servidor ya rellenados.</p>
              </div>
            </div>`;
            btn.disabled = false;
        } catch (err) {
            btn.disabled = false;
            banner(describeError(err));
        }
    });

    card.querySelectorAll('[data-revoke-link]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('¿Revocar el vínculo? El cliente conservará su copia local.')) return;
        try {
            await api(`/vehicle-links/${btn.dataset.revokeLink}`, { method: 'DELETE' });
            toast('Vínculo revocado');
            route();
        } catch (err) { banner(describeError(err)); }
    }));
}

async function viewVehicle(id) {
    let vehicle, metrics, timeline, costReport;
    try {
        [{ vehicle }, { metrics }, { report: costReport }] = await Promise.all([
            api(`/vehicles/${id}`),
            api(`/vehicles/${id}/metrics`),
            api(`/vehicles/${id}/cost-report?group=month`),
        ]);
        timeline = (await api(`/vehicles/${id}/timeline?limit=50`)).items;
    } catch (err) {
        banner(describeError(err));
        location.hash = '#/vehicles';
        return;
    }

    const upcoming = metrics.upcoming.map(p => `
      <div class="upcoming">
        <strong>${esc(p.maintenanceTypeName ?? 'Plan')}</strong> ·
        ${p.nextDueM != null ? `a los ${fmtKm(p.nextDueM)}` : ''}${p.nextDueM != null && p.nextDueAt != null ? ' o ' : ''}
        ${p.nextDueAt != null ? fmtDate(p.nextDueAt) : ''}
      </div>`).join('');

    const totals = metrics.totals.map(t => metricCard(
        `Total ${t.currency}`, fmtMoney(t.totalCents, t.currency))).join('');

    const costReportHtml = costReport?.periods?.length ? `
    <div class="card">
      <h2>Costos por mes</h2>
      <table>
        <thead><tr><th>Mes</th><th class="num">Combustible</th><th class="num">Gastos</th><th class="num">Mantenimiento</th><th class="num">Total</th></tr></thead>
        <tbody>${costReport.periods.map(p => `
          <tr>
            <td>${esc(p.period)}</td>
            <td class="num">${p.fuel ? fmtMoney(p.fuel, p.currency) : '—'}</td>
            <td class="num">${p.expense ? fmtMoney(p.expense, p.currency) : '—'}</td>
            <td class="num">${p.maintenance ? fmtMoney(p.maintenance, p.currency) : '—'}</td>
            <td class="num"><strong>${fmtMoney(p.total, p.currency)}</strong></td>
          </tr>`).join('')}</tbody>
      </table>
    </div>` : '';

    const [linksData, dtc, anomalies, recordings, attachments] = await Promise.all([
        api(`/vehicle-links?vehicle=${id}`).catch(() => ({ items: [] })),
        api(`/dtc-events?vehicle=${id}&limit=50`).catch(() => ({ items: [] })),
        api(`/anomalies?vehicle=${id}&limit=50`).catch(() => ({ items: [] })),
        api(`/recordings?vehicle=${id}&limit=50`).catch(() => ({ items: [] })),
        api(`/attachments?vehicle=${id}&limit=50`).catch(() => ({ items: [] })),
    ]);
    $('#view').innerHTML = `
    <div class="card">
      <a href="#/vehicles">← Vehículos</a>
      <h2 style="margin-top:8px">${esc(vehicle.plate || 'Sin placa')} <span class="muted">${esc([vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' · '))}</span>
        <span class="tag ${vehicle.status === 'archived' ? 'archived' : ''}">${esc(vehicle.status)}</span></h2>
      <div class="muted">VIN ${esc(vehicle.vin ?? '—')} · Odómetro ${fmtKm(vehicle.odometerCurrentM)} · Moneda ${esc(vehicle.currency ?? '—')}</div>
      <div class="metrics" style="margin-top:12px">
        ${totals || metricCard('Total', '—')}
        ${metricCard('Llenados', metrics.fuel.count)}
        ${metricCard('Consumo', metrics.fuel.consumption ? `${metrics.fuel.consumption.litersPer100km} L/100km` : '—')}
        ${metricCard('Servicios', metrics.maintenanceCount)}
      </div>
      ${upcoming ? `<h3 style="margin-top:14px">Próximos servicios</h3>${upcoming}` : ''}
      ${can('vehicle.archive') && vehicle.status !== 'archived'
        ? `<button class="ghost small" id="archive-vehicle" style="margin-top:12px">Archivar vehículo</button>` : ''}
    </div>
    ${costReportHtml}
    <div class="card">
      <h2>Línea de tiempo</h2>
      ${timelineTable(timeline)}
    </div>
    ${pairingCard(id, linksData)}
    ${diagnosticsCards({ dtc, anomalies, recordings })}
    ${attachmentsCard(id, attachments)}
    <div class="grid cols-2">
      <div class="card">
        <h2>Combustible</h2>
        ${tableFuel(await api(`/fuel-entries?vehicle=${id}&limit=20`))}
        ${can('cost.write') ? fuelForm(id) : ''}
      </div>
      <div class="card">
        <h2>Gastos</h2>
        ${tableExpenses(await api(`/expenses?vehicle=${id}&limit=20`))}
        ${can('cost.write') ? expenseForm(id) : ''}
      </div>
      <div class="card">
        <h2>Mantenimiento</h2>
        ${tablePlans(await api(`/maintenance-plans?vehicle=${id}`))}
        ${tableRecords(await api(`/maintenance-records?vehicle=${id}&limit=20`))}
        ${can('cost.write') ? planAndRecordForms(id) : ''}
      </div>
    </div>`;

    $('#archive-vehicle')?.addEventListener('click', async () => {
        if (!confirm('¿Archivar el vehículo? Conserva el historial.')) return;
        try {
            const res = await api(`/vehicles/${id}`, {
                method: 'DELETE',
                sync: { entity: 'vehicle', op: 'delete', id },
            });
            if (!res.queued) toast('Vehículo archivado');
            route();
        } catch (err) { banner(describeError(err)); }
    });
    bindPairing(id);
    bindDiagnostics();
    bindAttachments(id);
    bindFuelForm(id);
    bindExpenseForm(id);
    bindPlanAndRecordForms(id);
}

const tableFuel = (data) => data.items.length ? `
  <table>
    <thead><tr><th>Fecha</th><th class="num">Odómetro</th><th class="num">Volumen</th><th class="num">Total</th><th></th></tr></thead>
    <tbody>${data.items.map(e => `
      <tr>
        <td>${fmtDate(e.filledAt)}${e.isFull ? ' <span class="tag">lleno</span>' : ''}</td>
        <td class="num">${fmtKm(e.odometerM)}</td>
        <td class="num">${(e.volumeMl / 1000).toLocaleString('es')} L</td>
        <td class="num">${fmtMoney(e.totalCents, e.currency)}</td>
        <td class="row-actions">${can('cost.write') ? `<button class="ghost small" data-del-fuel="${esc(e.id)}">✕</button>` : ''}</td>
      </tr>`).join('')}
    </tbody>
  </table>` : '<p class="empty">Sin llenados.</p>';

const tableExpenses = (data) => data.items.length ? `
  <table>
    <thead><tr><th>Fecha</th><th>Categoría</th><th class="num">Monto</th><th></th></tr></thead>
    <tbody>${data.items.map(e => `
      <tr>
        <td>${fmtDate(e.incurredAt)}</td>
        <td>${esc(e.category)}</td>
        <td class="num">${fmtMoney(e.amountCents, e.currency)}</td>
        <td class="row-actions">${can('cost.write') ? `<button class="ghost small" data-del-expense="${esc(e.id)}">✕</button>` : ''}</td>
      </tr>`).join('')}
    </tbody>
  </table>` : '<p class="empty">Sin gastos.</p>';

const tablePlans = (data) => data.items.length ? `
  <table>
    <thead><tr><th>Plan</th><th class="num">Intervalo</th><th class="num">Próximo</th><th></th></tr></thead>
    <tbody>${data.items.map(p => `
      <tr>
        <td>${esc(p.maintenanceTypeName ?? 'Plan')} ${p.active ? '' : '<span class="tag archived">inactivo</span>'}</td>
        <td class="num">${p.intervalKm ? `${fmtKm(p.intervalKm)}` : ''}${p.intervalKm && p.intervalMonths ? ' / ' : ''}${p.intervalMonths ? `${p.intervalMonths} meses` : ''}</td>
        <td class="num">${p.nextDueM != null ? fmtKm(p.nextDueM) : ''}${p.nextDueM != null && p.nextDueAt ? ' · ' : ''}${p.nextDueAt ? fmtDate(p.nextDueAt) : ''}</td>
        <td class="row-actions">${can('catalog.manage') && p.active ? `<button class="ghost small" data-del-plan="${esc(p.id)}">✕</button>` : ''}</td>
      </tr>`).join('')}
    </tbody>
  </table>` : '<p class="empty">Sin planes.</p>';

const tableRecords = (data) => data.items.length ? `
  <table>
    <thead><tr><th>Fecha</th><th>Servicio</th><th class="num">Mano de obra</th><th class="num">Repuestos</th><th class="num">Total</th><th></th></tr></thead>
    <tbody>${data.items.map(r => `
      <tr>
        <td>${fmtDate(r.performedAt)}</td>
        <td>${esc(r.maintenanceTypeName ?? r.vendor ?? '—')}</td>
        <td class="num">${r.laborCents != null ? fmtMoney(r.laborCents, r.currency) : '—'}</td>
        <td class="num">${r.partsCents != null ? fmtMoney(r.partsCents, r.currency) : '—'}</td>
        <td class="num">${fmtMoney(r.totalCents, r.currency)}</td>
        <td class="row-actions">${can('cost.write') ? `<button class="ghost small" data-del-record="${esc(r.id)}">✕</button>` : ''}</td>
      </tr>`).join('')}
    </tbody>
  </table>` : '<p class="empty">Sin servicios registrados.</p>';

const fuelForm = (vehicleId) => `
  <details class="form-box">
    <summary>Nuevo llenado</summary>
    <form id="form-fuel" data-vehicle="${esc(vehicleId)}" class="inline">
      <label>Fecha<input type="datetime-local" name="filledAt" required></label>
      <label>Odómetro (m)<input type="number" name="odometerM" min="0" required></label>
      <label>Volumen (L)<input type="number" step="0.01" name="liters" required></label>
      <label>Total<input type="number" step="0.01" name="total" required></label>
      <label>Tanque lleno<select name="isFull"><option value="true">Sí</option><option value="false">No</option></select></label>
      <label>Estación<input name="station" maxlength="120"></label>
      <label>Combustible<select name="fuelTypeId">
        <option value="">—</option>
        ${state.caches.fuelTypes.map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}
      </select></label>
      <label>Factura/foto<input type="file" name="attachment" accept="image/*,application/pdf"></label>
      <button class="primary">Registrar</button>
    </form>
  </details>`;

const expenseForm = (vehicleId) => `
  <details class="form-box">
    <summary>Nuevo gasto</summary>
    <form id="form-expense" data-vehicle="${esc(vehicleId)}" class="inline">
      <label>Categoría<input name="category" required maxlength="40" placeholder="lavado, llantas…"></label>
      <label>Fecha<input type="datetime-local" name="incurredAt" required></label>
      <label>Odómetro (m)<input type="number" name="odometerM" min="0"></label>
      <label>Monto<input type="number" step="0.01" name="amount" required></label>
      <label>Proveedor<input name="vendor" maxlength="120"></label>
      <label>Factura/foto<input type="file" name="attachment" accept="image/*,application/pdf"></label>
      <button class="primary">Registrar</button>
    </form>
  </details>`;

const planAndRecordForms = (vehicleId) => `
  <details class="form-box">
    <summary>Nuevo plan</summary>
    <form id="form-plan" data-vehicle="${esc(vehicleId)}" class="inline">
      <label>Tipo<select name="maintenanceTypeId">
        <option value="">—</option>
        ${state.caches.maintenanceTypes.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}
      </select></label>
      <label>Intervalo km<input type="number" name="intervalKm" min="1"></label>
      <label>Intervalo meses<input type="number" name="intervalMonths" min="1"></label>
      <button class="primary">Crear plan</button>
    </form>
  </details>
  <details class="form-box">
    <summary>Registrar servicio</summary>
    <form id="form-record" data-vehicle="${esc(vehicleId)}" class="inline">
      <label>Fecha<input type="datetime-local" name="performedAt" required></label>
      <label>Odómetro (m)<input type="number" name="odometerM" min="0"></label>
      <label>Tipo<select name="maintenanceTypeId">
        <option value="">—</option>
        ${state.caches.maintenanceTypes.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}
      </select></label>
      <label>Plan<select name="planId">
        <option value="">—</option>
      </select></label>
      <label>Mano de obra<input type="number" step="0.01" name="labor"></label>
      <label>Repuestos<input type="number" step="0.01" name="parts"></label>
      <label>Número de parte<input name="part_number" maxlength="60" placeholder="Referencia del repuesto"></label>
      <label>Total<input type="number" step="0.01" name="total" required></label>
      <label>Proveedor<input name="vendor" maxlength="120"></label>
      <label>Factura/foto<input type="file" name="attachment" accept="image/*,application/pdf"></label>
      <button class="primary">Registrar</button>
    </form>
  </details>`;

const localInput = (isoLocal) => {
    // datetime-local sin zona → se envía como hora local del taller con offset.
    const d = new Date(isoLocal);
    return d.toISOString();
};

function bindFuelForm(vehicleId) {
    const form = $('#form-fuel');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(form);
        const localId = uuidv7();
        const body = {
            id: localId,
            vehicleId,
            filledAt: localInput(f.get('filledAt')),
            odometerM: Number(f.get('odometerM')),
            volumeMl: Math.round(Number(f.get('liters')) * 1000),
            totalCents: Math.round(Number(f.get('total')) * 100),
            isFull: f.get('isFull') === 'true',
            station: f.get('station') || null,
            fuelTypeId: f.get('fuelTypeId') || null,
        };
        try {
            const res = await api('/fuel-entries', {
                method: 'POST', body,
                sync: { entity: 'fuel_entry', op: 'upsert', id: localId, data: body },
            });
            if (!res.queued) {
                await attachOptional(form, vehicleId, {
                    entity: 'fuel_entry', entityId: res.entry?.id, kind: 'invoice',
                });
                toast('Llenado registrado');
            }
            route();
        } catch (err) { banner(describeError(err)); }
    });
    $('#view').querySelectorAll('[data-del-fuel]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('¿Borrar el llenado?')) return;
        try {
            const res = await api(`/fuel-entries/${btn.dataset.delFuel}`, {
                method: 'DELETE',
                sync: { entity: 'fuel_entry', op: 'delete', id: btn.dataset.delFuel },
            });
            if (!res.queued) toast('Llenado borrado');
            route();
        } catch (err) { banner(describeError(err)); }
    }));
}

function bindExpenseForm(vehicleId) {
    const form = $('#form-expense');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(form);
        const localId = uuidv7();
        const body = {
            id: localId,
            vehicleId,
            category: String(f.get('category')).trim(),
            incurredAt: localInput(f.get('incurredAt')),
            odometerM: f.get('odometerM') ? Number(f.get('odometerM')) : null,
            amountCents: Math.round(Number(f.get('amount')) * 100),
            vendor: f.get('vendor') || null,
        };
        try {
            const res = await api('/expenses', {
                method: 'POST', body,
                sync: { entity: 'expense', op: 'upsert', id: localId, data: body },
            });
            if (!res.queued) {
                await attachOptional(form, vehicleId, {
                    entity: 'expense', entityId: res.expense?.id, kind: 'invoice',
                });
                toast('Gasto registrado');
            }
            route();
        } catch (err) { banner(describeError(err)); }
    });
    $('#view').querySelectorAll('[data-del-expense]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('¿Borrar el gasto?')) return;
        try {
            const res = await api(`/expenses/${btn.dataset.delExpense}`, {
                method: 'DELETE',
                sync: { entity: 'expense', op: 'delete', id: btn.dataset.delExpense },
            });
            if (!res.queued) toast('Gasto borrado');
            route();
        } catch (err) { banner(describeError(err)); }
    }));
}

function bindPlanAndRecordForms(vehicleId) {
    const planForm = $('#form-plan');
    const recordForm = $('#form-record');
    // Poblar el selector de planes del registro de servicios.
    api(`/maintenance-plans?vehicle=${vehicleId}&active=1`).then(({ items }) => {
        if (!recordForm) return;
        const select = recordForm.querySelector('select[name=planId]');
        select.innerHTML = '<option value="">—</option>'
            + items.map(p => `<option value="${esc(p.id)}">${esc(p.maintenanceTypeName ?? 'Plan')} (${p.nextDueM != null ? fmtKm(p.nextDueM) : 'sin fecha'})</option>`).join('');
    }).catch(() => {});

    planForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(planForm);
        const localId = uuidv7();
        const body = {
            id: localId,
            vehicleId,
            maintenanceTypeId: f.get('maintenanceTypeId') || null,
            intervalKm: f.get('intervalKm') ? Number(f.get('intervalKm')) : null,
            intervalMonths: f.get('intervalMonths') ? Number(f.get('intervalMonths')) : null,
        };
        try {
            const res = await api('/maintenance-plans', {
                method: 'POST', body,
                sync: { entity: 'maintenance_plan', op: 'upsert', id: localId, data: body },
            });
            if (!res.queued) toast('Plan creado');
            route();
        } catch (err) { banner(describeError(err)); }
    });
    $('#view').querySelectorAll('[data-del-plan]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('¿Desactivar el plan?')) return;
        try {
            const res = await api(`/maintenance-plans/${btn.dataset.delPlan}`, {
                method: 'DELETE',
                sync: { entity: 'maintenance_plan', op: 'delete', id: btn.dataset.delPlan },
            });
            if (!res.queued) toast('Plan desactivado');
            route();
        } catch (err) { banner(describeError(err)); }
    }));

    recordForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(recordForm);
        const labor = f.get('labor') ? Math.round(Number(f.get('labor')) * 100) : null;
        const parts = f.get('parts') ? Math.round(Number(f.get('parts')) * 100) : null;
        const localId = uuidv7();
        const body = {
            id: localId,
            vehicleId,
            performedAt: localInput(f.get('performedAt')),
            odometerM: f.get('odometerM') ? Number(f.get('odometerM')) : null,
            maintenanceTypeId: f.get('maintenanceTypeId') || null,
            planId: f.get('planId') || null,
            laborCents: labor,
            partsCents: parts,
            totalCents: Math.round(Number(f.get('total')) * 100),
            vendor: f.get('vendor') || null,
            part_number: f.get('part_number')?.trim() || null,
        };
        try {
            const res = await api('/maintenance-records', {
                method: 'POST', body,
                sync: { entity: 'maintenance_record', op: 'upsert', id: localId, data: body },
            });
            if (!res.queued) {
                await attachOptional(recordForm, vehicleId, {
                    entity: 'maintenance_record', entityId: res.record?.id, kind: 'invoice',
                });
                toast('Servicio registrado');
            }
            route();
        } catch (err) { banner(describeError(err)); }
    });
    $('#view').querySelectorAll('[data-del-record]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('¿Borrar el registro de servicio?')) return;
        try {
            const res = await api(`/maintenance-records/${btn.dataset.delRecord}`, {
                method: 'DELETE',
                sync: { entity: 'maintenance_record', op: 'delete', id: btn.dataset.delRecord },
            });
            if (!res.queued) toast('Servicio borrado');
            route();
        } catch (err) { banner(describeError(err)); }
    }));
}

// ------------------------------------------------------------------ ajustes

async function viewSettings() {
    const [{ org, counts }, locations, members] = await Promise.all([
        api('/orgs/current'),
        can('location.read') ? api('/locations').catch(() => ({ items: [] })) : { items: [] },
        can('member.read') ? api('/members').catch(() => ({ items: [] })) : { items: [] },
    ]);
    $('#view').innerHTML = `
    <div class="grid cols-2">
      <div class="card">
        <h2>Organización</h2>
        <p><strong>${esc(org.name)}</strong> <span class="tag">${esc(org.planCode)}</span></p>
        <p class="muted">Zona horaria ${esc(org.timezone)} · Moneda ${esc(org.currency)} ·
          Unidades ${esc(org.units)} · Identificador ${esc(org.slug)}</p>
        <div class="metrics">
          ${metricCard('Vehículos', counts.vehicles)}
          ${metricCard('Ubicaciones', counts.locations)}
          ${metricCard('Miembros', counts.members)}
          ${metricCard('Clientes', counts.customers)}
        </div>
      </div>
      <div class="card">
        <h2>Ubicaciones</h2>
        ${locations.items.length ? `<table><tbody>
          ${locations.items.map(l => `<tr><td>${esc(l.name)}</td><td class="muted">${esc(l.address ?? '')}</td><td>${l.active ? '' : '<span class="tag archived">inactiva</span>'}</td></tr>`).join('')}
        </tbody></table>` : '<p class="empty">Sin ubicaciones.</p>'}
        ${can('catalog.manage') ? `
        <details class="form-box"><summary>Nueva ubicación</summary>
          <form id="form-location" class="inline">
            <label>Nombre<input name="name" required maxlength="120"></label>
            <label>Dirección<input name="address" maxlength="200"></label>
            <label>Teléfono<input name="phone" maxlength="40"></label>
            <button class="primary">Crear</button>
          </form>
        </details>` : ''}
      </div>
      <div class="card">
        <h2>Miembros</h2>
        ${members.items.length ? `<table><tbody>
          ${members.items.map(m => `<tr>
            <td>${esc(m.user?.email ?? '')}</td>
            <td><span class="tag">${esc(m.role)}</span></td>
            <td class="muted">${esc(m.user?.name ?? '')}</td>
          </tr>`).join('')}
        </tbody></table>` : '<p class="empty">Sin miembros o sin permiso para verlos.</p>'}
        ${can('member.manage') ? `
        <details class="form-box"><summary>Invitar miembro</summary>
          <form id="form-member" class="inline">
            <label>Correo<input type="email" name="email" required></label>
            <label>Nombre<input name="name" maxlength="120"></label>
            <label>Rol<select name="role">
              <option value="technician">Técnico</option>
              <option value="reception">Recepción</option>
              <option value="admin">Administrador</option>
            </select></label>
            <label>Contraseña provisional<input type="password" name="password" minlength="8" required></label>
            <button class="primary">Invitar</button>
          </form>
        </details>` : ''}
      </div>
    </div>`;

    $('#form-location')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
            await api('/locations', { method: 'POST', body: {
                name: String(f.get('name')).trim(),
                address: f.get('address') || null,
                phone: f.get('phone') || null,
            }});
            toast('Ubicación creada');
            route();
        } catch (err) { banner(describeError(err)); }
    });
    $('#form-member')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
            await api('/members', { method: 'POST', body: {
                email: String(f.get('email')).trim(),
                name: f.get('name') || null,
                role: f.get('role'),
                password: f.get('password'),
            }});
            toast('Miembro invitado');
            route();
        } catch (err) { banner(describeError(err)); }
    });
}

// ------------------------------------------------------------------ router

async function route() {
    banner(null);
    const hash = location.hash || '#/vehicles';
    document.querySelectorAll('.tabs a').forEach(a => {
        a.classList.toggle('active', hash.startsWith(a.getAttribute('href')));
    });
    const view = $('#view');
    view.textContent = 'Cargando…';
    try {
        if (hash.startsWith('#/vehicles/')) {
            await viewVehicle(hash.slice('#/vehicles/'.length));
        } else if (hash.startsWith('#/settings')) {
            await viewSettings();
        } else {
            await viewVehicles();
        }
    } catch (err) {
        if (err instanceof ApiError && err.status === 401) return; // logout ya actuó
        banner(describeError(err));
        view.textContent = '';
    }
}

// ------------------------------------------------------------------ arranque

$('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
        const res = await api('/auth/login', {
            method: 'POST',
            body: { email: String(f.get('email')).trim(), password: String(f.get('password')) },
        });
        state.token = res.token;
        localStorage.setItem(TOKEN_KEY, res.token);
        await afterLogin();
    } catch (err) {
        const el = $('#login-error');
        el.textContent = err.message;
        el.hidden = false;
    }
});

$('#org-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-org]');
    if (!btn) return;
    state.orgId = btn.dataset.org;
    await enterApp();
});

$('#logout-1').addEventListener('click', logout);
$('#logout-2').addEventListener('click', logout);
window.addEventListener('hashchange', () => { if (!$('#screen-app').hidden) route(); });

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
}

if (state.token) {
    afterLogin().catch((err) => {
        // Sin red pero con sesión guardada y caché: arranque offline.
        if (!(err instanceof ApiError) && state.orgId) {
            enterOffline();
            return;
        }
        if (err instanceof ApiError && (err.status === 401 || err.code === 'org_required')) {
            if (err.status === 401) logout();
        }
        banner(describeError(err));
    });
} else {
    renderAuth();
}

/**
 * PWA de taller — shell v1 (misma-origen contra apps/shop-server).
 *
 * Local-first llega después (IndexedDB + outbox); por ahora todo es en línea.
 * Sin framework ni paso de compilación: vistas como funciones que devuelven
 * HTML escapado. El token y la organización activa viven en localStorage.
 */

/**
 * Módulos puros de shop-core servidos por el propio servidor: ids UUID v7 y
 * motor de sincronización (cola + lotes + reintentos, docs §7.5).
 */
import { createSyncEngine, localStorageAdapter, uuidv7 } from '/vendor/shop-core/index.js';

const TOKEN_KEY = 'shop.token.v1';
const ORG_KEY = 'shop.org.v1';
const DEVICE_KEY = 'shop.device.v1';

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
    online: navigator.onLine,
    caches: { fuelTypes: [], maintenanceTypes: [] },
};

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
 * local-first y devuelve `{ queued: true }` en vez de romper la UI.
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
    return payload;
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
    state.engine = null;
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
    state.caches.fuelTypes = (await api('/catalogs/fuel-types')).items;
    state.caches.maintenanceTypes = (await api('/catalogs/maintenance-types')).items;

    // Motor de sincronización por organización: cola en localStorage, cursor
    // propio y reintentos exponenciales (docs §7.5).
    state.engine = createSyncEngine({
        adapter: localStorageAdapter(localStorage, { key: `shop.sync.${state.orgId}` }),
        transport: {
            push: (batch) => api('/sync/push', { method: 'POST', body: batch }),
            pull: (since, limit) => api(`/sync/pull?since=${since}&limit=${limit}`),
        },
        deviceId: deviceId(),
        onEvent: onSyncEvent,
        onApply: () => { /* la vista se refresca por REST tras el flush */ },
    });
    updateSyncBadge();
    flushSync({ silent: true });
    route();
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
    el.hidden = false;
    el.classList.toggle('offline', !state.online);
    if (!state.online) {
        el.textContent = 'Sin conexión';
        el.title = pending ? `${pending} cambio(s) en cola` : '';
    } else if (pending > 0) {
        el.textContent = `${pending} pendiente${pending === 1 ? '' : 's'}`;
        el.title = 'Cambios guardados localmente; se envían al recuperar conexión';
    } else {
        el.textContent = 'Sincronizado';
        el.title = '';
    }
}

/** Vacía la cola y avanza el cursor del servidor. */
async function flushSync({ silent = false } = {}) {
    if (!state.engine || !state.online) { updateSyncBadge(); return; }
    try {
        const before = state.engine.pending();
        const res = await state.engine.flush({ force: true });
        await state.engine.pull().catch(() => {});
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
const ROLE_CAPS = {
    owner: ['vehicle.create', 'vehicle.update', 'vehicle.archive', 'cost.write', 'catalog.manage', 'member.read', 'member.manage', 'org.update'],
    admin: ['vehicle.create', 'vehicle.update', 'vehicle.archive', 'cost.write', 'catalog.manage', 'member.read', 'member.manage', 'org.update'],
    technician: ['vehicle.create', 'vehicle.update', 'cost.write'],
    reception: ['vehicle.create'],
    customer: [],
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
    const data = await api(`/vehicles?count=1${q ? `&q=${encodeURIComponent(q)}` : ''}`);
    $('#view').innerHTML = `
    <div class="card">
      <div class="search-bar">
        <input id="vehicle-search" placeholder="Buscar placa, VIN, marca o modelo…" value="${esc(q)}">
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
          <label>Notas<input name="notes" maxlength="200"></label>
          <button class="primary">Guardar</button>
        </form>
      </details>
    </div>`;

    $('#vehicle-search').addEventListener('change', (e) => {
        $('#view').dataset.q = e.target.value.trim();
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
          <td><span class="tag">${esc(kindLabel(i.kind))}</span></td>
          <td>${esc(i.label || i.detail || '—')}</td>
          <td class="num">${fmtKm(i.odometerM)}</td>
          <td class="num">${fmtMoney(i.amountCents, i.currency)}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;
}

const kindLabel = { fuel: 'Combustible', expense: 'Gasto', maintenance: 'Mantenimiento' };

async function viewVehicle(id) {
    let vehicle, metrics, timeline;
    try {
        [{ vehicle }, { metrics }] = await Promise.all([
            api(`/vehicles/${id}`), api(`/vehicles/${id}/metrics`),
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
    <div class="card">
      <h2>Línea de tiempo</h2>
      ${timelineTable(timeline)}
    </div>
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
      <label>Total<input type="number" step="0.01" name="total" required></label>
      <label>Proveedor<input name="vendor" maxlength="120"></label>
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
            if (!res.queued) toast('Llenado registrado');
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
            if (!res.queued) toast('Gasto registrado');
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
        };
        try {
            const res = await api('/maintenance-records', {
                method: 'POST', body,
                sync: { entity: 'maintenance_record', op: 'upsert', id: localId, data: body },
            });
            if (!res.queued) toast('Servicio registrado');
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
        if (err instanceof ApiError && (err.status === 401 || err.code === 'org_required')) {
            if (err.status === 401) logout();
        }
        banner(describeError(err));
    });
} else {
    renderAuth();
}

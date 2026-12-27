/**
 * Panel de conexión con el taller (docs §7.6): emparejamiento por código,
 * consentimiento granular de subida y revocación. Solo en la PWA personal
 * (main-direct.js); el resto de plataformas no lo muestran.
 *
 * Local-first: la PWA personal no tiene cuenta. El vínculo vive en
 * localStorage y el token (typ 'link') solo autoriza UN vehículo.
 */
import { t } from './i18n.js';

export const SHOP_LINK_KEY = 'obd.shoplink.v1';
/** Aviso para que otros módulos (cola de subida) reaccionen al emparejar. */
export const SHOP_LINK_EVENT = 'obd:shoplink';
const PERMS = ['fuel', 'expenses', 'maintenance', 'dtc', 'recordings', 'attachments'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Vínculo guardado (o null). Compartido con la cola de subida. */
export function loadShopLink() {
    try { return JSON.parse(globalThis.localStorage?.getItem(SHOP_LINK_KEY)) ?? null; } catch { return null; }
}
const save = (value) => {
    try {
        if (value) localStorage.setItem(SHOP_LINK_KEY, JSON.stringify(value));
        else localStorage.removeItem(SHOP_LINK_KEY);
    } catch { /* almacenamiento lleno o privado */ }
    try { window.dispatchEvent(new CustomEvent(SHOP_LINK_EVENT)); } catch { /* sin DOM */ }
};

/** URL de la API del taller, sin barra final y con la base de la API. */
const apiBase = (server) => `${String(server || '').trim().replace(/\/+$/, '')}/api/obd2-garage`;

/**
 * Rutas del contrato OpenFusionAPI: cada operación es un recurso estático con
 * sufijo de entorno (`/prd`) y siempre POST para escrituras.
 */
export const RESOURCE = Object.freeze({
    me: '/links/me',
    accept: '/links/accept',
    revoke: '/vehicle-links/delete',
    recordingCreate: '/recordings/create',
    recordingChunk: '/recordings/chunks',
    anomaly: '/anomalies/create',
    dtc: '/dtc-events/create',
});

/** Cliente HTTP del taller (lo reutiliza la cola de subida). */
export async function shopApi(server, token, path, { method = 'GET', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    // Las escrituras son POST en el contrato; el id (si lo hay) viaja en el cuerpo.
    const write = method !== 'GET';
    const url = `${apiBase(server)}${path}/prd`;
    let res;
    try {
        res = await fetch(url, {
            method: write ? 'POST' : method, headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new Error(t('shop.errNetwork'));
    }
    const text = await res.text();
    const payload = text ? JSON.parse(text) : null;
    if (!res.ok) {
        const err = new Error(payload?.error || t('shop.errHttp'));
        err.status = res.status;
        err.code = payload?.code;
        throw err;
    }
    return payload;
}

export function startShopLink({ toast = () => {} } = {}) {
    const card = $('shopLinkCard');
    if (!card) return null;
    card.hidden = false;
    const body = $('shopLinkBody');
    let state = loadShopLink();
    let checking = false;

    const permChips = (permissions) => PERMS
        .filter(key => permissions?.[key])
        .map(key => `<span class="tag">${esc(t(`shop.perm.${key}`))}</span>`)
        .join(' ') || `<span class="hint">${esc(t('shop.permsNone'))}</span>`;

    function render() {
        if (!state) {
            body.innerHTML = `
        <p class="hint" data-i18n="shop.hint">${esc(t('shop.hint'))}</p>
        <button id="shopPair" class="btn primary">${esc(t('shop.pair'))}</button>
        <p class="hint">${esc(t('shop.version', { v: appVersion() }))}</p>`;
            $('shopPair').addEventListener('click', openDialog);
            return;
        }
        const stale = state.error;
        body.innerHTML = `
      <dl class="kv">
        <dt>${esc(t('shop.org'))}</dt><dd>${esc(state.org?.name ?? '—')}${stale ? ` <span class="tag bad">${esc(t('shop.stale'))}</span>` : ''}</dd>
        <dt>${esc(t('shop.vehicle'))}</dt><dd>${esc([state.vehicle?.plate, state.vehicle?.make, state.vehicle?.model].filter(Boolean).join(' · ') || '—')}</dd>
        <dt>${esc(t('shop.perms'))}</dt><dd>${permChips(state.link?.permissions)}</dd>
      </dl>
      <div class="row actions">
        <button id="shopRefresh" class="btn ghost">${esc(t('shop.refresh'))}</button>
        <button id="shopRevoke" class="btn ghost">${esc(t('shop.revoke'))}</button>
      </div>
      <p class="hint">${esc(t('shop.version', { v: appVersion() }))}</p>`;
        $('shopRefresh').addEventListener('click', () => refresh());
        $('shopRevoke').addEventListener('click', () => revoke());
    }

    /** Comprueba el vínculo contra el servidor (silencioso al arrancar). */
    async function refresh({ silent = false } = {}) {
        if (!state || checking) return;
        checking = true;
        try {
            const me = await shopApi(state.server, state.token, RESOURCE.me);
            state = { ...state, link: me.link, vehicle: me.vehicle, org: me.org, error: false };
            save(state);
        } catch (err) {
            state.error = true;
            if (!silent) toast(err.message);
        } finally {
            checking = false;
            render();
        }
    }

    async function revoke() {
        if (!state) return;
        if (!confirm(t('shop.revokeConfirm'))) return;
        try {
            await shopApi(state.server, state.token, RESOURCE.revoke, {
                method: 'POST', body: { id: state.link.id },
            });
        } catch { /* aunque falle la red, se desvincula en local */ }
        state = null;
        save(null);
        render();
        toast(t('shop.revoked'));
    }

    function openDialog(prefill = {}) {
        const dlg = document.createElement('dialog');
        dlg.id = 'shopLinkDialog';
        dlg.innerHTML = `
      <form method="dialog" id="shopLinkForm" class="stack">
        <h3>${esc(t('shop.pairTitle'))}</h3>
        <label class="field"><span>${esc(t('shop.server'))}</span>
          <input name="server" required placeholder="http://192.168.1.50:8787"
                 value="${esc(prefill.server ?? state?.server ?? '')}"></label>
        <label class="field"><span>${esc(t('shop.code'))}</span>
          <input name="code" required maxlength="8" minlength="8" autocomplete="off"
                 style="text-transform:uppercase" value="${esc(prefill.code ?? '')}"></label>
        <fieldset><legend>${esc(t('shop.perms'))}</legend>
          ${PERMS.map(key => `
            <label class="check"><input type="checkbox" name="perm-${key}" ${key === 'fuel' || key === 'dtc' ? 'checked' : ''}>
              ${esc(t(`shop.perm.${key}`))}</label>`).join('')}
        </fieldset>
        <p class="hint">${esc(t('shop.pairHint'))}</p>
        <p id="shopLinkError" class="error" hidden></p>
        <div class="row actions">
          <button type="button" class="btn ghost" id="shopCancel">${esc(t('shop.cancel'))}</button>
          <button type="submit" class="btn primary">${esc(t('shop.accept'))}</button>
        </div>
      </form>`;
        document.body.appendChild(dlg);
        dlg.showModal();
        const close = () => dlg.close();
        dlg.querySelector('#shopCancel').addEventListener('click', close);
        const form = dlg.querySelector('#shopLinkForm');
        form.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const data = new FormData(form);
            const server = String(data.get('server')).trim();
            const code = String(data.get('code')).trim().toUpperCase();
            const permissions = Object.fromEntries(PERMS.map(key => [key, data.get(`perm-${key}`) === 'on']));
            const error = dlg.querySelector('#shopLinkError');
            error.hidden = true;
            const btn = form.querySelector('button[type=submit]');
            btn.disabled = true;
            try {
                const res = await shopApi(server, null, RESOURCE.accept, {
                    method: 'POST',
                    body: { code, deviceId: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), permissions },
                });
                state = {
                    server, token: res.token, link: res.link,
                    vehicle: res.vehicle, org: res.org, error: false,
                };
                save(state);
                close();
                render();
                toast(t('shop.paired'));
            } catch (err) {
                error.textContent = err.status === 0 || err.message.includes('red')
                    ? t('shop.errNetworkCors') : err.message;
                error.hidden = false;
            } finally {
                btn.disabled = false;
            }
        });
        dlg.addEventListener('close', () => dlg.remove());
    }

    // Llegar desde el QR del taller: ?vinculo=CÓDIGO&servidor=URL
    const params = new URLSearchParams(location.search);
    if (params.get('vinculo') && params.get('servidor')) {
        openDialog({ code: params.get('vinculo'), server: params.get('servidor') });
        params.delete('vinculo');
        params.delete('servidor');
        const rest = params.toString();
        history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
    }

    render();
    if (state) refresh({ silent: true });
    return { refresh };
}

/** Versión de la app: la inyecta el build en <meta name="app-version">. */
export function appVersion() {
    const meta = document.querySelector('meta[name="app-version"]')?.content;
    return meta || window.OBDII_VERSION || 'dev';
}

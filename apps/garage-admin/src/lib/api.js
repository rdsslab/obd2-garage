/**
 * Cliente HTTP de la PWA de taller.
 *
 * Contrato: `/api/obd2-garage/<resource>/prd` (entornos OpenFusionAPI). La
 * sesión viaja en `X-Garage-Token` (mismo origen) y la organización en
 * `X-Org-Id`; nunca se manda el org en el cuerpo. Los errores de la plataforma
 * y de Garage llegan como `{ error, code, trace_id, fields }`.
 */

const BASE = '/api/obd2-garage';
const ENVIRONMENT = 'prd';

export class ApiError extends Error {
    constructor(status, payload) {
        super(payload?.error || `Error HTTP ${status}`);
        this.status = status;
        this.code = payload?.code ?? null;
        this.fields = payload?.fields ?? null;
        this.traceId = payload?.trace_id ?? null;
    }
}

const storageKey = 'garage.session';

export const session = {
    load() {
        try {
            const raw = localStorage.getItem(storageKey);
            if (!raw) return null;
            const value = JSON.parse(raw);
            return value?.token ? value : null;
        } catch {
            return null;
        }
    },
    save(value) {
        try {
            localStorage.setItem(storageKey, JSON.stringify(value));
        } catch { /* almacenamiento lleno o privado */ }
    },
    clear() {
        try {
            localStorage.removeItem(storageKey);
        } catch { /* ignorar */ }
    },
};

/**
 * Llama a una operación.
 * @param {string} resource p. ej. `/vehicles/list`
 * @param {{method?: string, query?: Record<string, unknown>, body?: unknown, token?: string|null, orgId?: string|null}} options
 */
export async function call(resource, { method = 'GET', query, body, token, orgId } = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
        if (value === undefined || value === null || value === '') continue;
        params.set(key, String(value));
    }
    const search = params.toString();
    const url = `${BASE}${resource}/${ENVIRONMENT}${search ? `?${search}` : ''}`;
    const headers = {};
    const bearer = token ?? session.load()?.token ?? null;
    if (bearer) headers['x-garage-token'] = bearer;
    const org = orgId ?? session.load()?.orgId ?? null;
    if (org) headers['x-org-id'] = org;
    if (body !== undefined) headers['content-type'] = 'application/json';

    const response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let payload = null;
    if (text) {
        try {
            payload = JSON.parse(text);
        } catch {
            payload = { error: text.slice(0, 200) };
        }
    }
    if (!response.ok) throw new ApiError(response.status, payload);
    return payload;
}

/** Operaciones de solo lectura (se pueden cachear para offline). */
export const read = (resource, query, options) => call(resource, { ...options, method: 'GET', query });

/** Escrituras: la plataforma solo expone GET/POST en el manifiesto CORS. */
export const write = (resource, body, query, options) => call(resource, {
    ...options, method: 'POST', body, query,
});

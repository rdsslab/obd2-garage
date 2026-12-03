/**
 * Retención de datos locales de la PWA personal.
 *
 * La ventana por defecto es de 15 días para las muestras y grabaciones. El
 * usuario puede ampliarla de 15 en 15 días sin tope; a los 3 días y al día
 * anterior del vencimiento se muestra un aviso. Los agregados de 1 minuto y
 * los DTC/anomalías se conservan 12 meses.
 *
 * Este módulo no toca IndexedDB ni el DOM: solo calcula fechas y decide qué
 * registros están fuera de la ventana, para poder probarlo con un reloj fijo.
 */
export const RETENTION_KEY = 'obd.retention.v1';
export const DAY_MS = 86_400_000;

export const RETENTION_DEFAULTS = Object.freeze({
    windowDays: 15,
    extensionDays: 15,
    warnDays: 3,
    aggregateDays: 365,
    dtcDays: 365,
});

const clampInt = (value, fallback, min, max) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Normaliza la configuración guardada y descarta valores absurdos. */
export function normalizeRetention(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
        windowDays: clampInt(source.windowDays, RETENTION_DEFAULTS.windowDays, 1, 3650),
        extensionDays: clampInt(source.extensionDays, RETENTION_DEFAULTS.extensionDays, 1, 365),
        warnDays: clampInt(source.warnDays, RETENTION_DEFAULTS.warnDays, 0, 30),
        aggregateDays: clampInt(source.aggregateDays, RETENTION_DEFAULTS.aggregateDays, 1, 3650),
        dtcDays: clampInt(source.dtcDays, RETENTION_DEFAULTS.dtcDays, 1, 3650),
        updatedAt: Number(source.updatedAt) || null,
    };
}

export function loadRetention(storage = globalThis.localStorage) {
    try {
        const raw = storage?.getItem(RETENTION_KEY);
        return normalizeRetention(raw ? JSON.parse(raw) : null);
    } catch {
        return normalizeRetention(null);
    }
}

export function saveRetention(storage, settings) {
    const clean = normalizeRetention(settings);
    try { storage?.setItem(RETENTION_KEY, JSON.stringify(clean)); } catch { /* blocked */ }
    return clean;
}

/**
 * Estado de la ventana de retención a partir del registro más antiguo.
 * `daysLeft` es cuántos días faltan para que ese registro se borre.
 */
export function retentionStatus({ oldestAt, now = Date.now(), windowDays = RETENTION_DEFAULTS.windowDays, warnDays = RETENTION_DEFAULTS.warnDays } = {}) {
    const start = Number(oldestAt);
    if (!Number.isFinite(start) || start <= 0) return { ageDays: null, daysLeft: null, level: 'empty' };
    const ageMs = Math.max(0, now - start);
    const leftMs = windowDays * DAY_MS - ageMs;
    const daysLeft = Math.ceil(leftMs / DAY_MS);
    let level = 'ok';
    if (leftMs <= 0) level = 'expired';
    else if (daysLeft <= 1) level = 'last';
    else if (daysLeft <= warnDays) level = 'soon';
    return { ageDays: Math.floor(ageMs / DAY_MS), daysLeft, level };
}

/** Amplía la ventana (+15 días por defecto) y devuelve la configuración nueva. */
export function extendRetention(settings, { days, now = Date.now() } = {}) {
    const clean = normalizeRetention(settings);
    // Sin argumento usa la prórroga configurada; un valor <= 0 no cambia nada.
    if (days != null && Number(days) <= 0) return clean;
    const extra = clampInt(days, clean.extensionDays, 1, 365);
    return { ...clean, windowDays: clean.windowDays + extra, updatedAt: now };
}

/** Separa una lista por antigüedad. Los registros sin fecha se conservan. */
export function partitionByAge(items, { now = Date.now(), days = RETENTION_DEFAULTS.windowDays, getTime = (x) => x?.createdAt } = {}) {
    const cutoff = now - days * DAY_MS;
    const kept = [];
    const removed = [];
    for (const item of Array.isArray(items) ? items : []) {
        const t = Number(getTime(item));
        if (Number.isFinite(t) && t > 0 && t < cutoff) removed.push(item);
        else kept.push(item);
    }
    return { kept, removed };
}

/** El registro más antiguo de una lista (o null). */
export function oldestTime(items, getTime = (x) => x?.createdAt) {
    let oldest = null;
    for (const item of Array.isArray(items) ? items : []) {
        const t = Number(getTime(item));
        if (Number.isFinite(t) && t > 0 && (oldest == null || t < oldest)) oldest = t;
    }
    return oldest;
}

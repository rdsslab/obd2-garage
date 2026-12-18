/**
 * Registro de eventos persistente (pestaña «Registro»).
 *
 * Antes vivía solo en el DOM de la sesión: al recargar la página se perdía, así
 * que un filtro por fechas no tenía sentido. Ahora se guarda en localStorage
 * con dos límites: 500 entradas y 30 días. Las entradas se guardan de más
 * reciente a más antigua, igual que se pintan.
 *
 * `storage` es inyectable para poder probarlo sin navegador; si el navegador
 * lo bloquea, las funciones degradan a memoria y la UI sigue funcionando.
 */
const KEY = 'obd.log.v1';
const MAX_ENTRIES = 500;
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

const LEVELS = ['info', 'warn', 'error', 'ok'];

export const newLogId = () => `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Normaliza una entrada: nivel conocido, marca de tiempo y texto recortado. */
export function normalizeEntry(entry, i = 0) {
    const raw = typeof entry === 'string' ? { msg: entry } : (entry || {});
    const level = LEVELS.includes(raw.level) ? raw.level : 'info';
    const t = Number(raw.t);
    return {
        id: String(raw.id || `${newLogId()}-${i}`),
        level,
        t: Number.isFinite(t) && t > 0 ? t : Date.now(),
        msg: String(raw.msg ?? '').slice(0, 500),
    };
}

/** Descarta las entradas antiguas y recorta el exceso (se queda con las nuevas). */
export function pruneEntries(list = [], { now = Date.now(), maxAgeMs = MAX_AGE_MS, max = MAX_ENTRIES } = {}) {
    const cutoff = now - maxAgeMs;
    return list
        .filter(e => Number(e.t) >= cutoff)
        .sort((a, b) => b.t - a.t)
        .slice(0, max);
}

/** Lee el registro guardado (vacío si no hay nada o el almacenamiento falla). */
export function loadLog(storage = safeStorage()) {
    try {
        const raw = storage?.getItem(KEY);
        if (!raw) return [];
        const list = JSON.parse(raw);
        return pruneEntries(Array.isArray(list) ? list.map(normalizeEntry) : []);
    } catch { return []; }
}

/** Añade entradas nuevas al principio y las poda. Devuelve la lista resultante. */
export function appendLog(entries = [], storage = safeStorage()) {
    const current = loadLog(storage);
    const seen = new Set(current.map(e => e.id));
    const fresh = (Array.isArray(entries) ? entries : [entries])
        .map((e, i) => normalizeEntry(e, i))
        .filter(e => !seen.has(e.id));
    const next = pruneEntries([...fresh, ...current]);
    saveLog(next, storage);
    return next;
}

export function saveLog(list, storage = safeStorage()) {
    try { storage?.setItem(KEY, JSON.stringify(list)); } catch { /* sin almacenamiento */ }
}

export function clearLog(storage = safeStorage()) {
    try { storage?.removeItem(KEY); } catch { /* ignore */ }
    return [];
}

function safeStorage() {
    try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** ¿Cae `t` dentro del rango [from, to] en días naturales? */
export function withinDates(t, from, to) {
    if (!from && !to) return true;
    const day = 86400000;
    const d = new Date(Number(t) || 0);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (from) {
        const f = Date.parse(`${from}T00:00:00`);
        if (Number.isFinite(f) && start < f) return false;
    }
    if (to) {
        const u = Date.parse(`${to}T23:59:59`);
        if (Number.isFinite(u) && start > u) return false;
    }
    return true;
}
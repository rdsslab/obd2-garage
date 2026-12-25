/**
 * Catálogo remoto de perfiles de ECU.
 *
 * La PWA es estática (GitHub Pages) y ya instalada en los móviles: para que el
 * desarrollador pueda publicar un perfil nuevo o refinar uno existente *sin*
 * que el usuario actualice la app, el catálogo se descarga al arrancar y se
 * fusiona con el que viaja dentro de la aplicación.
 *
 * Orden de prioridad: remoto → copia guardada en este dispositivo → incluido
 * en la app. Cualquier fallo de red o JSON inválido degrada silenciosamente al
 * siguiente escalón: nunca deja a la app sin perfiles.
 */
import { parseCatalog, registerCatalog, ECU_PROFILES, KWP_DATA_BLOCKS } from '@obdii/core';

const CACHE_KEY = 'obd.ecuCatalog.v1';
const MAX_AGE_MS = 14 * 24 * 3600 * 1000;   // sin red, la copia vale 14 días
const FETCH_TIMEOUT_MS = 6000;

/** Ruta relativa al listado: se publica junto a la PWA. */
let catalogUrl = 'ecu-catalog.json';
export const setCatalogUrl = (url) => { if (url) catalogUrl = url; };
export const getCatalogUrl = () => catalogUrl;

const readCache = (storage) => {
    try {
        const raw = storage?.getItem(CACHE_KEY);
        if (!raw) return null;
        const entry = JSON.parse(raw);
        if (!entry?.doc || Date.now() - (entry.at ?? 0) > MAX_AGE_MS) return null;
        return entry;
    } catch { return null; }
};

const writeCache = (storage, doc) => {
    try { storage?.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), doc })); } catch { /* modo privado */ }
};

/**
 * Descarga, valida y registra el catálogo remoto.
 *
 * @param {object} [o]
 * @param {string} [o.url]
 * @param {typeof fetch} [o.fetchImpl]
 * @param {Storage} [o.storage]
 * @param {number} [o.timeoutMs]
 * @param {(entry:{level:string,msg:string,t:number}) => void} [o.onLog]
 * @returns {Promise<{source:'remote'|'cache'|'bundled', added:string[], updated:string[], skipped:string[], error?:string}>}
 */
export async function loadEcuCatalog({
    url, fetchImpl, storage, timeoutMs = FETCH_TIMEOUT_MS, onLog = () => {},
    // Inyectable para poder probar sin mutar los catálogos reales de la app.
    existing = { ECU_PROFILES, KWP_DATA_BLOCKS },
} = {}) {
    const target = url ?? catalogUrl;
    const store = storage ?? globalThis.localStorage ?? null;
    const log = (level, msg) => onLog({ level, msg, t: Date.now() });

    const apply = (doc) => {
        const parsed = parseCatalog(doc);
        if (!parsed.ok) return { ok: false, error: parsed.error };
        const report = registerCatalog({
            blocks: parsed.blocks,
            profiles: parsed.profiles,
            existing,
            onSkip: (msg) => log('info', msg),
        });
        return { ok: true, ...report };
    };

    // 1) red: manda el published, sea cual sea la copia local
    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        const res = await (fetchImpl ?? globalThis.fetch?.bind(globalThis))(target, { cache: 'no-store', signal: ctrl.signal });
        clearTimeout(timer);
        if (res?.ok) {
            const doc = await res.json();
            const r = apply(doc);
            if (r.ok) {
                writeCache(store, doc);
                const n = r.added.length + r.updated.length;
                if (n > 0) log('info', `Catálogo de perfiles actualizado (${n} de ${Object.keys(doc.profiles ?? {}).length})`);
                return { source: 'remote', ...r };
            }
            log('warn', `Catálogo remoto descartado: ${r.error}`);
        }
    } catch { /* sin red o URL inválida: se intenta la copia local */ }

    // 2) copia guardada en este dispositivo
    const cached = readCache(store);
    if (cached) {
        const r = apply(cached.doc);
        if (r.ok) return { source: 'cache', ...r };
    }

    // 3) el que viaja dentro de la app
    return { source: 'bundled', added: [], updated: [], skipped: [] };
}

/**
 * Identificadores del taller.
 *
 * Todas las entidades usan UUID v7 generado en el dispositivo: ordenable por
 * tiempo (los índices no se fragmentan) y sin coordinación con el servidor.
 * El servidor nunca reasigna un id que venga del cliente; solo valida el
 * formato. Este módulo no depende de Node ni del navegador: usa
 * `globalThis.crypto.getRandomValues`.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const randomBytes = (length) => {
    const out = new Uint8Array(length);
    const c = globalThis.crypto;
    if (!c?.getRandomValues) throw new Error('No hay generador criptográfico disponible');
    c.getRandomValues(out);
    return out;
};

const hex = (byte) => byte.toString(16).padStart(2, '0');

/**
 * Genera un UUID v7.
 * @param {number} [timestamp] milisegundos Unix (por defecto `Date.now()`).
 * @param {(n: number) => Uint8Array} [source] fuente de bytes aleatorios (tests).
 */
export function uuidv7(timestamp = Date.now(), source = randomBytes) {
    const ms = Math.trunc(Number(timestamp) || 0);
    if (!Number.isSafeInteger(ms) || ms < 0) throw new Error('Marca de tiempo inválida para UUID v7');
    const bytes = source(16);
    if (!(bytes instanceof Uint8Array) || bytes.length !== 16) {
        throw new Error('La fuente aleatoria debe devolver 16 bytes');
    }

    // 48 bits de tiempo big-endian (válido hasta el año ~10889).
    for (let i = 0; i < 6; i++) {
        bytes[i] = Math.floor(ms / 2 ** (8 * (5 - i))) & 0xff;
    }
    bytes[6] = 0x70 | (bytes[6] & 0x0f); // versión 7
    bytes[8] = 0x80 | (bytes[8] & 0x3f); // variante RFC 4122

    const s = Array.from(bytes, hex).join('');
    return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** ¿Es un UUID con formato RFC 4122 (cualquier versión 1–8)? */
export function isUuid(value) {
    return typeof value === 'string' && UUID_RE.test(value);
}

/** Extrae la marca de tiempo de un UUID v7 (o `null` si no lo es). */
export function uuidv7Time(value) {
    if (!isUuid(value) || value[14].toLowerCase() !== '7') return null;
    const ms = Number.parseInt(value.replace(/-/g, '').slice(0, 12), 16);
    return Number.isSafeInteger(ms) ? ms : null;
}

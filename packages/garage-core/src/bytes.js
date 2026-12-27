/**
 * Utilidades de bytes sin dependencia del global `Buffer`.
 *
 * El sandbox de OpenFusionAPI (`vm.createContext`) no expone `Buffer`, `URL`,
 * `URLSearchParams` ni `TextEncoder`: solo las variables que la plataforma
 * inyecta (`crypto`, `sequelize`, `request`, …) y los intrínsecos de ECMAScript.
 * Este módulo cubre las conversiones que necesita el dominio usando solo
 * `crypto` (inyectado) y código portable, de modo que el mismo bundle funciona
 * en Node (pruebas) y en el sandbox.
 */

const HEX = '0123456789abcdef';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64URL = B64.slice(0, 62) + '-_';

/** Decodifica un hexadecimal a `Uint8Array`. */
export function fromHex(hex) {
    const text = String(hex ?? '');
    const out = new Uint8Array(Math.floor(text.length / 2));
    for (let i = 0; i < out.length; i += 1) {
        const high = HEX.indexOf(text[i * 2].toLowerCase());
        const low = HEX.indexOf(text[i * 2 + 1].toLowerCase());
        if (high < 0 || low < 0) throw new Error('hexadecimal inválido');
        out[i] = (high << 4) | low;
    }
    return out;
}

/** Codifica bytes a hexadecimal. */
export function toHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
        out += HEX[(bytes[i] >> 4) & 0x0f] + HEX[bytes[i] & 0x0f];
    }
    return out;
}

const decodeBase64 = (input, alphabet) => {
    const text = String(input ?? '').replace(/[^A-Za-z0-9+/_-]/g, '');
    const lookup = new Map();
    for (let i = 0; i < alphabet.length; i += 1) lookup.set(alphabet[i], i);
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    for (const ch of text) {
        const value = lookup.get(ch);
        if (value === undefined) continue;
        buffer = (buffer << 6) | value;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 0xff);
        }
    }
    return new Uint8Array(bytes);
};

const encodeBase64 = (bytes, alphabet) => {
    let out = '';
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < bytes.length; i += 1) {
        buffer = (buffer << 8) | bytes[i];
        bits += 8;
        while (bits >= 6) {
            bits -= 6;
            out += alphabet[(buffer >> bits) & 0x3f];
        }
    }
    if (bits > 0) out += alphabet[(buffer << (6 - bits)) & 0x3f];
    return out;
};

/** Decodifica base64 estándar a bytes. */
export const fromBase64 = (value) => decodeBase64(value, B64);

/** Codifica bytes a base64 estándar. */
export const toBase64 = (bytes) => encodeBase64(bytes, B64);

/** Decodifica base64url (JWT) a bytes. */
export const fromBase64Url = (value) => decodeBase64(String(value ?? '').replace(/-/g, '+').replace(/_/g, '/'), B64);

/** Codifica bytes a base64url (JWT). */
export const toBase64Url = (bytes) => encodeBase64(bytes, B64URL);

/** Codifica una cadena UTF-8 a bytes. */
export function utf8Encode(text) {
    const str = String(text ?? '');
    const out = [];
    for (let i = 0; i < str.length; i += 1) {
        let code = str.charCodeAt(i);
        if (code < 0x80) {
            out.push(code);
        } else if (code < 0x800) {
            out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
            const next = str.charCodeAt(i + 1);
            code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
            i += 1;
            out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        } else {
            out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
    }
    return new Uint8Array(out);
}

/** Decodifica bytes UTF-8 a cadena. */
export function utf8Decode(bytes) {
    let out = '';
    let i = 0;
    while (i < bytes.length) {
        const byte = bytes[i];
        let code;
        if (byte < 0x80) {
            code = byte;
            i += 1;
        } else if ((byte & 0xe0) === 0xc0) {
            code = ((byte & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
            i += 2;
        } else if ((byte & 0xf0) === 0xe0) {
            code = ((byte & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
            i += 3;
        } else {
            code = ((byte & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12)
                | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
            i += 4;
        }
        out += String.fromCodePoint(code);
    }
    return out;
}

/** Longitud UTF-8 en bytes (equivalente a `Buffer.byteLength(text, 'utf8')`). */
export const byteLength = (text) => utf8Encode(text).length;

/** Concatena fragmentos (string | Uint8Array) en un único `Uint8Array`. */
export function concat(chunks) {
    const parts = chunks.map((chunk) => (
        typeof chunk === 'string' ? utf8Encode(chunk) : chunk
    ));
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

/** Comparación en tiempo constante para bytes de la misma longitud. */
export function timingSafeEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
    return diff === 0;
}

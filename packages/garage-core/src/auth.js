/**
 * Contraseñas y tokens.
 *
 * Contraseñas: scrypt con sal aleatoria por usuario.
 * Sesión: JWT HS256 firmado con la AppVar `GARAGE_JWT_KEY`.
 *
 * No usa el global `Buffer` ni `TextEncoder`: el sandbox de OpenFusionAPI no
 * los expone, así que las conversiones viven en `./bytes.js` y el hashing se
 * apoya en el módulo `crypto` que la plataforma inyecta.
 */
import crypto from 'node:crypto';
import {
    fromHex, fromBase64Url, toHex, toBase64Url, timingSafeEqual, utf8Encode, utf8Decode,
} from './bytes.js';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

const randomBytes = (size) => {
    if (typeof crypto?.randomBytes === 'function') return new Uint8Array(crypto.randomBytes(size));
    const out = new Uint8Array(size);
    if (typeof crypto?.getRandomValues === 'function') return crypto.getRandomValues(out);
    for (let i = 0; i < size; i += 1) out[i] = Math.floor(Math.random() * 256);
    return out;
};

export function hashPassword(password, salt = randomBytes(16)) {
    if (typeof password !== 'string' || password.length < 8) {
        throw new Error('La contraseña debe tener al menos 8 caracteres');
    }
    const hash = new Uint8Array(crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT));
    return `scrypt$${toHex(salt)}$${toHex(hash)}`;
}

export function verifyPassword(password, stored) {
    if (typeof stored !== 'string') return false;
    const [scheme, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = fromHex(hashHex);
    const actual = new Uint8Array(crypto.scryptSync(
        String(password ?? ''), fromHex(saltHex), expected.length, SCRYPT,
    ));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function sign(data, key) {
    return crypto.createHmac('sha256', String(key)).update(String(data)).digest('base64url');
}

/**
 * Emite un JWT HS256 con `sub`, `iat`, `exp` y `jti`.
 */
export function signJwt(payload, key, { ttlSeconds = 12 * 3600, now = Date.now(), typ = 'JWT' } = {}) {
    const header = toBase64Url(utf8Encode(JSON.stringify({ alg: 'HS256', typ })));
    const iat = Math.floor(now / 1000);
    const body = toBase64Url(utf8Encode(JSON.stringify({
        ...payload,
        iat,
        exp: iat + Math.max(60, Math.floor(ttlSeconds)),
        jti: crypto.randomUUID(),
    })));
    const data = `${header}.${body}`;
    return `${data}.${sign(data, key)}`;
}

/** Devuelve el payload si el token es válido y no expiró; si no, `null`. */
export function verifyJwt(token, key, { now = Date.now() } = {}) {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, signature] = parts;
    const data = `${header}.${body}`;
    // Ambas firmas se decodifican de base64url antes de comparar en tiempo constante.
    let expected;
    let actual;
    try {
        expected = fromBase64Url(sign(data, key));
        actual = fromBase64Url(signature);
    } catch {
        return null;
    }
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

    let payload;
    try {
        payload = JSON.parse(utf8Decode(fromBase64Url(body)));
    } catch {
        return null;
    }
    if (!payload || typeof payload !== 'object') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(now / 1000)) return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    return payload;
}

/** Token de sesión: `Authorization: Bearer` o `X-Garage-Token` (mismo origen). */
export function bearerToken(headers) {
    const raw = headers?.authorization ?? headers?.Authorization ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(String(raw).trim());
    if (match) return match[1].trim();
    const garage = headers?.['x-garage-token'] ?? headers?.['X-Garage-Token'];
    return garage ? String(garage).trim() : null;
}

/** HMAC-SHA256 de un código de emparejamiento con pepper. Nunca guarda el código en claro. */
export function hashCode(code, pepper) {
    return crypto.createHmac('sha256', String(pepper)).update(String(code)).digest('hex');
}

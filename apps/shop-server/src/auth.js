/**
 * Contraseñas y tokens.
 *
 * Contraseñas: scrypt con sal aleatoria por usuario.
 * Sesión: JWT HS256 firmado con `JWT_KEY`. En producción la autenticación
 * puede delegarse en OpenFusionAPI; el formato del token y la resolución de
 * membresías no cambian.
 */
import crypto from 'node:crypto';
import { timingSafeEqual } from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password, salt = crypto.randomBytes(16)) {
    if (typeof password !== 'string' || password.length < 8) {
        throw new Error('La contraseña debe tener al menos 8 caracteres');
    }
    const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT);
    return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
    if (typeof stored !== 'string') return false;
    const [scheme, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password ?? ''), Buffer.from(saltHex, 'hex'), expected.length, SCRYPT);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

function sign(data, key) {
    return crypto.createHmac('sha256', key).update(data).digest('base64url');
}

/**
 * Emite un JWT HS256 con `sub`, `iat`, `exp` y `jti`.
 */
export function signJwt(payload, key, { ttlSeconds = 12 * 3600, now = Date.now() } = {}) {
    const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const iat = Math.floor(now / 1000);
    const body = b64url(JSON.stringify({
        ...payload,
        iat,
        exp: iat + Math.max(60, Math.floor(ttlSeconds)),
        jti: crypto.randomUUID(),
    }));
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
    try {
        expected = Buffer.from(sign(data, key), 'base64url');
    } catch {
        return null;
    }
    let actual;
    try {
        actual = Buffer.from(signature, 'base64url');
    } catch {
        return null;
    }
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

    let payload;
    try {
        payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
    if (!payload || typeof payload !== 'object') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(now / 1000)) return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    return payload;
}

/** Token de portador de la cabecera Authorization, o `null`. */
export function bearerToken(headers) {
    const raw = headers?.authorization ?? headers?.Authorization ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(String(raw).trim());
    return match ? match[1].trim() : null;
}

/**
 * Emparejamiento PWA personal ↔ taller (docs §7.6 y §4.2).
 *
 * El taller genera un código de 8 caracteres (sin caracteres ambiguos), con
 * TTL de 10 minutos y un solo uso; el servidor guarda solo su hash. El
 * consentimiento es granular: qué tipo de datos autoriza subir el cliente.
 */

/** Sin 0/O, 1/I/L para dictarlo por teléfono sin confusiones. */
export const PAIRING_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const PAIRING_CODE_LENGTH = 8;
export const PAIRING_TTL_MS = 10 * 60 * 1000; // 10 minutos (docs §7.6)
export const PAIRING_MAX_ATTEMPTS = 5;        // límite de intentos por código

/** Permisos de subida consentidos (docs §4.2). */
export const LINK_PERMISSIONS = Object.freeze([
    'fuel', 'expenses', 'maintenance', 'dtc', 'recordings', 'attachments',
]);

/** Genera un código del alfabeto seguro con el generador aleatorio dado. */
export function createPairingCode(random = Math.random) {
    let code = '';
    for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
        code += PAIRING_ALPHABET[Math.floor(random() * PAIRING_ALPHABET.length)];
    }
    return code;
}

/** Normaliza lo tecleado/escaneado: mayúsculas, sin espacios ni guiones. */
export function normalizePairingCode(input) {
    const code = String(input ?? '').toUpperCase().replace(/[\s-]/g, '');
    return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(code) ? code : null;
}

/**
 * Filtra el consentimiento a las claves conocidas y lo vuelve booleano.
 * Sin `input`, devuelve `defaults` (o todo falso).
 */
export function normalizePermissions(input, defaults = null) {
    const base = defaults ?? Object.fromEntries(LINK_PERMISSIONS.map(k => [k, false]));
    const out = {};
    for (const key of LINK_PERMISSIONS) {
        out[key] = input == null || typeof input !== 'object' || !(key in input)
            ? Boolean(base[key])
            : Boolean(input[key]);
    }
    return out;
}

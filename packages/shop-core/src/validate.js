/**
 * Validación de entrada del taller.
 *
 * Motor pequeño y sin dependencias: cada entidad declara su especificación y
 * el motor devuelve datos normalizados o un `ValidationError` con un mapa de
 * campos. El servidor ignora cualquier propiedad no declarada, de modo que
 * meter `org_id` en el cuerpo nunca cambia la organización.
 */

export class ValidationError extends Error {
    constructor(fields, message = 'Datos inválidos') {
        super(message);
        this.name = 'ValidationError';
        this.code = 'validation';
        this.status = 400;
        this.fields = fields && typeof fields === 'object' ? fields : { _: String(fields) };
    }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
// VIN estándar: 17 caracteres sin I, O ni Q (se confunden con 1, 0 y 0).
// Se admiten 5–17 por vehículos anteriores a 1981 y matrices cortas.
const VIN_RE = /^[A-HJ-NPR-Z0-9]{5,17}$/;

export const isPlainObject = (value) => (
    value !== null && typeof value === 'object' && !Array.isArray(value)
);

export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();

export function slugify(value) {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
}

/** ¿Es una cadena ISO 8601 con zona explícita (Z u offset)? */
export function isIsoTimestamp(value) {
    if (typeof value !== 'string') return false;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
    const time = Date.parse(value);
    return Number.isFinite(time);
}

/** Normaliza fecha/hora a ISO UTC (`Date`, milisegundos o ISO con zona). */
export function toIsoTimestamp(value) {
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
    if (isIsoTimestamp(value)) return new Date(value).toISOString();
    return null;
}

const fail = (fields, key, message) => {
    fields[key] = message;
};

const normalizeWithSpec = (spec, raw, key, fields) => {
    const type = spec.type ?? 'string';

    if (raw === null || raw === undefined) {
        if (spec.required) fail(fields, key, `${spec.label ?? key} es obligatorio`);
        else if (spec.nullable) return { present: true, value: null };
        return { present: false };
    }

    if (typeof raw === 'string' && spec.trim !== false) raw = raw.trim();
    if (typeof raw === 'string' && raw === '') {
        if (spec.required) fail(fields, key, `${spec.label ?? key} es obligatorio`);
        else if (spec.nullable) return { present: true, value: null };
        return { present: false };
    }

    switch (type) {
        case 'string': {
            let value = String(raw);
            if (spec.upper) value = value.toUpperCase();
            if (spec.lower) value = value.toLowerCase();
            const max = spec.max ?? 200;
            const min = spec.min ?? 0;
            if (value.length < min) {
                fail(fields, key, `${spec.label ?? key} debe tener al menos ${min} caracteres`);
                return { present: false };
            }
            if (value.length > max) {
                fail(fields, key, `${spec.label ?? key} no puede superar ${max} caracteres`);
                return { present: false };
            }
            if (spec.pattern && !spec.pattern.test(value)) {
                fail(fields, key, spec.message ?? `${spec.label ?? key} tiene un formato inválido`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'integer': {
            const value = typeof raw === 'number' ? raw : Number(String(raw));
            if (!Number.isInteger(value)) {
                fail(fields, key, `${spec.label ?? key} debe ser un entero`);
                return { present: false };
            }
            if (spec.min !== undefined && value < spec.min) {
                fail(fields, key, `${spec.label ?? key} debe ser ≥ ${spec.min}`);
                return { present: false };
            }
            if (spec.max !== undefined && value > spec.max) {
                fail(fields, key, `${spec.label ?? key} debe ser ≤ ${spec.max}`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'number': {
            const value = typeof raw === 'number' ? raw : Number(String(raw));
            if (!Number.isFinite(value)) {
                fail(fields, key, `${spec.label ?? key} debe ser numérico`);
                return { present: false };
            }
            if (spec.min !== undefined && value < spec.min) {
                fail(fields, key, `${spec.label ?? key} debe ser ≥ ${spec.min}`);
                return { present: false };
            }
            if (spec.max !== undefined && value > spec.max) {
                fail(fields, key, `${spec.label ?? key} debe ser ≤ ${spec.max}`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'boolean': {
            if (typeof raw === 'boolean') return { present: true, value: raw };
            if (raw === 'true' || raw === 1 || raw === '1') return { present: true, value: true };
            if (raw === 'false' || raw === 0 || raw === '0') return { present: true, value: false };
            fail(fields, key, `${spec.label ?? key} debe ser verdadero o falso`);
            return { present: false };
        }

        case 'enum': {
            const value = String(raw);
            const values = spec.values ?? [];
            if (!values.includes(value)) {
                fail(fields, key, `${spec.label ?? key} debe ser uno de: ${values.join(', ')}`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'uuid': {
            const value = String(raw).toLowerCase();
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
                fail(fields, key, `${spec.label ?? key} debe ser un UUID válido`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'email': {
            const value = normalizeEmail(raw);
            if (!EMAIL_RE.test(value) || value.length > 254) {
                fail(fields, key, `${spec.label ?? key} no es un correo válido`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'currency': {
            const value = String(raw).trim().toUpperCase();
            if (!CURRENCY_RE.test(value)) {
                fail(fields, key, `${spec.label ?? key} debe ser un código ISO de 3 letras`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'timezone': {
            const value = String(raw).trim();
            if (!TIMEZONE_RE.test(value)) {
                fail(fields, key, `${spec.label ?? key} no es una zona horaria válida`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'slug': {
            const value = slugify(raw);
            if (!value || !SLUG_RE.test(value)) {
                fail(fields, key, `${spec.label ?? key} no genera un identificador válido`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'timestamp': {
            const value = toIsoTimestamp(raw);
            if (!value) {
                fail(fields, key, `${spec.label ?? key} debe ser una fecha ISO 8601 con zona`);
                return { present: false };
            }
            return { present: true, value };
        }

        case 'vin': {
            const value = String(raw).trim().toUpperCase();
            if (!VIN_RE.test(value)) {
                fail(fields, key, `${spec.label ?? key} no es un VIN válido`);
                return { present: false };
            }
            return { present: true, value: value || null };
        }

        case 'string-list': {
            if (!Array.isArray(raw)) {
                fail(fields, key, `${spec.label ?? key} debe ser una lista`);
                return { present: false };
            }
            const max = spec.maxItems ?? 50;
            if (raw.length > max) {
                fail(fields, key, `${spec.label ?? key} admite hasta ${max} elementos`);
                return { present: false };
            }
            const values = raw.map(item => String(item).trim()).filter(Boolean);
            return { present: true, value: values };
        }

        default:
            fail(fields, key, `${spec.label ?? key} tiene un tipo de validación desconocido`);
            return { present: false };
    }
};

/**
 * Valida un cuerpo contra una especificación.
 *
 * @param {Record<string, object>} spec
 * @param {unknown} input
 * @param {{partial?: boolean}} [options]
 * @returns {Record<string, any>} datos normalizados (solo claves conocidas)
 * @throws {ValidationError}
 */
export function validate(spec, input, { partial = false } = {}) {
    if (!isPlainObject(input)) {
        throw new ValidationError({ _: 'El cuerpo debe ser un objeto JSON' });
    }

    const fields = {};
    const data = {};
    let provided = 0;

    for (const [key, fieldSpec] of Object.entries(spec)) {
        const has = Object.prototype.hasOwnProperty.call(input, key);
        if (!has) {
            if (fieldSpec.required && !partial) fail(fields, key, `${fieldSpec.label ?? key} es obligatorio`);
            continue;
        }
        provided += 1;
        const result = normalizeWithSpec(fieldSpec, input[key], key, fields);
        if (result.present) data[key] = result.value;
    }

    if (partial && provided === 0) {
        throw new ValidationError({ _: 'No hay campos para actualizar' });
    }
    if (Object.keys(fields).length) throw new ValidationError(fields);
    return data;
}

/** Aplica valores por defecto a un objeto ya validado. */
export function withDefaults(data, defaults) {
    const out = { ...data };
    for (const [key, value] of Object.entries(defaults ?? {})) {
        if (out[key] === undefined) out[key] = typeof value === 'function' ? value() : value;
    }
    return out;
}

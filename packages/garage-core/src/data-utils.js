/**
 * Utilidades compartidas por los módulos de datos (mapeo SQL ↔ API).
 * Sin acceso a base: puras y testeables.
 */

export const toSnake = (key) => key.replace(/[A-Z0-9]/g, ch => `_${ch.toLowerCase()}`);

export const toCamel = (key) => key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

export const plain = (row) => {
    if (!row) return null;
    const out = {};
    for (const [key, value] of Object.entries(row)) out[key] = value;
    return out;
};

/** Fila SQL → objeto camelCase para la API. */
export function mapRow(row, { booleans = [] } = {}) {
    if (!row) return null;
    const out = {};
    for (const [key, value] of Object.entries(row)) {
        if (booleans.includes(key)) out[toCamel(key)] = value === 1 || value === true;
        else out[toCamel(key)] = value;
    }
    return out;
}

/** SET dinámico a partir de campos ya validados (lista blanca). */
export function buildAssignments(fields, values, { booleans = [] } = {}) {
    const assignments = [];
    for (const [key, value] of Object.entries(fields)) {
        if (!Object.prototype.hasOwnProperty.call(fields, key)) continue;
        const column = toSnake(key);
        values.push(booleans.includes(key) ? (value ? 1 : 0) : value);
        assignments.push(`${column} = ?`);
    }
    return assignments;
}

/** SUMA meses a una fecha ISO respetando fin de mes (31 ene + 1 m = 28/29 feb). */
export function addMonths(iso, months) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + Number(months));
    if (d.getUTCDate() < day) d.setUTCDate(0);
    return d.toISOString();
}

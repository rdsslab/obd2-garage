/**
 * Formato de hora y fecha para toda la UI: siempre HH:mm (24 h) y
 * AAAA-MM-DD HH:mm, igual que los campos de los formularios.
 *
 * Tolera valores ausentes o inválidos (devuelve '' en lugar de
 * "Invalid Date") porque los registros pueden llegar de importaciones,
 * de otros dispositivos o de emitores que no mandan marca de tiempo.
 */

const pad = (n) => String(n).padStart(2, '0');

function toDate(value) {
    if (value instanceof Date) return value;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return new Date(n);
    if (typeof value === 'string' && value.trim()) {
        const d = new Date(value);
        return Number.isFinite(d.getTime()) ? d : null;
    }
    return null;
}

/** Hora local HH:mm ('' si el valor no es una fecha válida). */
export function clock(value) {
    const d = toDate(value);
    return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
}

/** Fecha local AAAA-MM-DD ('' si no es válida). */
export function day(value) {
    const d = toDate(value);
    return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : '';
}

/** Fecha y hora locales AAAA-MM-DD HH:mm ('' si no es válida). */
export function dateTime(value) {
    const d = day(value);
    const h = clock(value);
    return [d, h].filter(Boolean).join(' ');
}
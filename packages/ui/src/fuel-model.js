/**
 * Cálculos de odómetro y consumo de combustible (sin efectos secundarios).
 *
 * Convención acordada:
 *  - km/gal y moneda/km son las métricas correctas (no L/100 km).
 *  - Un tanqueo parcial se corrige como `galones / (nivel_después / 100)`:
 *    los galones que pusiste representan ese porcentaje de un tanque lleno.
 *  - El km/gal "en vivo" no es un sensor de flujo: parte del histórico y se
 *    ajusta lo mínimo con velocidad, acelerador y estado del motor.
 */

export const FUEL_TYPES = ['type1', 'type2', 'type3'];
const SPEED_FIELDS = ['Vehicle Speed', 'Vehicle Speed (ECU)'];

export function toNumber(value, fallback = null) {
    if (value === '' || value == null) return fallback;
    if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
    const n = Number(String(value).trim().replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
}

export function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
}

export function round(n, decimals = 2) {
    if (!Number.isFinite(n)) return null;
    const f = 10 ** decimals;
    return Math.round(n * f) / f;
}

/** Fecha/hora local (no UTC) para los valores por defecto de los formularios. */
export function localDateTime(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

/** Marca de tiempo local de una entrada (date + time). */
export function entryTimestamp(entry) {
    if (!entry) return 0;
    if (entry.date) {
        const time = entry.time || '00:00';
        const t = Date.parse(`${entry.date}T${time.length === 5 ? `${time}:00` : time}`);
        if (Number.isFinite(t)) return t;
    }
    return Number(entry.createdAt) || 0;
}

/**
 * Completa total pagado, galones o precio/galón cuando falta uno de los tres.
 * Si están los tres, manda el par (total, galones), que es lo que el usuario
 * introduce normalmente.
 */
export function deriveFuelFields({ totalPaid, gallons, pricePerGallon } = {}) {
    let total = toNumber(totalPaid);
    let gal = toNumber(gallons);
    let price = toNumber(pricePerGallon);

    if (total != null && gal != null && gal > 0) price = total / gal;
    else if (total != null && price != null && price > 0) gal = total / price;
    else if (gal != null && price != null) total = gal * price;

    return {
        totalPaid: total == null ? null : round(total),
        gallons: gal == null ? null : round(gal, 3),
        pricePerGallon: price == null ? null : round(price),
    };
}

/** Galones "equivalentes a un tanque lleno" para un llenado parcial. */
export function effectiveGallons(entry) {
    const gal = toNumber(entry?.gallons, 0);
    if (!(gal > 0)) return 0;
    // Nivel 0 % no es válido como divisor; 5 % evita estimaciones absurdas.
    const level = clamp(toNumber(entry?.levelAfter, 100) ?? 100, 5, 100);
    return round(gal / (level / 100), 3);
}

/** Lectura del odómetro más cercana (antes o justo después) a una fecha. */
export function odometerAt(entries = [], when = 0, maxAgeMs = 7 * 24 * 3600 * 1000) {
    const list = entries
        .map(e => ({ e, t: entryTimestamp(e), km: toNumber(e.km) }))
        .filter(x => x.t && x.km != null)
        .sort((a, b) => a.t - b.t);
    if (!list.length) return null;
    const before = list.filter(x => x.t <= when).pop();
    if (before) return before.km;
    const after = list.find(x => x.t > when);
    return after && after.t - when <= maxAgeMs ? after.km : null;
}

/** Segmentos consecutivos entre tanqueos, con distancia y consumo del tramo. */
export function fuelSegments(entries = [], { odometerEntries = [] } = {}) {
    const logs = entries
        .map(e => {
            const t = entryTimestamp(e);
            return {
                entry: e,
                t,
                km: toNumber(e.km) ?? odometerAt(odometerEntries, t),
                gallons: toNumber(e.gallons, 0),
                effective: effectiveGallons(e),
                totalPaid: toNumber(e.totalPaid),
                pricePerGallon: toNumber(e.pricePerGallon),
            };
        })
        .filter(e => e.t > 0)
        .sort((a, b) => a.t - b.t);

    const out = [];
    for (let i = 1; i < logs.length; i++) {
        const prev = logs[i - 1];
        const cur = logs[i];
        if (!(cur.km > prev.km) || !(cur.effective > 0)) continue;
        const distanceKm = round(cur.km - prev.km, 1);
        const kmPerGal = distanceKm / cur.effective;
        const paid = cur.totalPaid != null ? cur.totalPaid
            : cur.pricePerGallon != null ? cur.pricePerGallon * cur.gallons : null;
        out.push({
            from: prev.entry,
            to: cur.entry,
            t: cur.t,
            distanceKm,
            gallons: cur.gallons,
            effectiveGallons: cur.effective,
            kmPerGal: round(kmPerGal, 3),
            costPerKm: paid != null && paid > 0 ? round(paid / distanceKm, 4) : null,
            pricePerGallon: cur.pricePerGallon,
            totalPaid: cur.totalPaid,
            levelAfter: toNumber(cur.entry.levelAfter, 100),
        });
    }
    return out;
}

/**
 * Kilometraje vigente del perfil: el más reciente entre tanqueos, cargas
 * manuales y mantenimientos. Si no hay ninguno, cae al kilometraje inicial.
 */
export function latestEffectiveKm(profile = null, fuelEntries = [], manualEntries = [], maintenanceEntries = []) {
    const latest = (list, source) => list
        .map(e => ({ e, t: entryTimestamp(e), km: toNumber(e.km), source }))
        .filter(x => x.t > 0 && x.km != null)
        .sort((a, b) => b.t - a.t)[0] || null;
    // En empate de fecha/hora: manual > mantenimiento > tanqueo.
    const priority = { manual: 3, maintenance: 2, fuel: 1 };
    const candidates = [
        latest(fuelEntries, 'fuel'),
        latest(manualEntries, 'manual'),
        latest(maintenanceEntries, 'maintenance'),
    ].filter(Boolean);
    candidates.sort((a, b) => (b.t - a.t) || ((priority[b.source] || 0) - (priority[a.source] || 0)));
    const chosen = candidates[0];
    if (!chosen) {
        const initial = toNumber(profile?.initialKm, 0) ?? 0;
        return { km: initial, source: 'initial', t: 0, entry: null };
    }
    return { km: chosen.km, source: chosen.source, t: chosen.t, entry: chosen.e };
}

/** Suma meses a una fecha conservando el día cuando existe (31 ene + 1 mes = 28/29 feb). */
export function addMonthsTimestamp(timestamp, months) {
    const n = Number(timestamp);
    const m = Number(months);
    if (!(n > 0) || !Number.isFinite(m) || m <= 0) return null;
    const d = new Date(n);
    const day = d.getDate();
    d.setMonth(d.getMonth() + Math.round(m));
    // Si el mes destino no tiene ese día, setMonth lo desborda al siguiente;
    // el día 0 del mes siguiente lo devuelve al último día del mes correcto.
    if (d.getDate() < day) d.setDate(0);
    return d.getTime();
}

/**
 * Estado de un mantenimiento por kilometraje y/o por meses.
 *
 * `now` se puede inyectar en las pruebas. El aviso por fecha solo aplica si la
 * entrada tiene fecha y `intervalMonths`; el aviso por km solo si tiene
 * `durationKm`. Si no hay ningún intervalo, el estado es `na`.
 */
export function maintenanceStatus(entry, currentKm, { now = Date.now() } = {}) {
    const km = toNumber(entry?.km, 0) ?? 0;
    const duration = toNumber(entry?.durationKm);
    const intervalMonths = toNumber(entry?.intervalMonths);
    const dueKm = duration > 0 ? km + duration : null;
    const dueAt = intervalMonths > 0 ? addMonthsTimestamp(entryTimestamp(entry), intervalMonths) : null;
    const cur = toNumber(currentKm, 0) ?? 0;

    if (!entry?.alertEnabled || (!(duration > 0) && !(dueAt > 0))) {
        return { state: 'na', dueKm, dueAt, leftKm: null, overdueKm: null, daysLeft: null, overdueDays: null };
    }

    let kmState = 'ok';
    let leftKm = null;
    let overdueKm = 0;
    if (duration > 0) {
        leftKm = Math.round(dueKm - cur);
        // "Próximo" dentro del 10 % del intervalo o 500 km, lo que sea menor.
        const soonWindow = Math.max(500, Math.round(duration * 0.1));
        if (leftKm < 0) { kmState = 'due'; overdueKm = Math.abs(leftKm); leftKm = 0; }
        else if (leftKm <= soonWindow) kmState = 'soon';
    }

    let timeState = 'ok';
    let daysLeft = null;
    let overdueDays = 0;
    if (dueAt > 0) {
        daysLeft = Math.ceil((dueAt - now) / 86400000);
        if (daysLeft < 0) { timeState = 'due'; overdueDays = Math.abs(daysLeft); daysLeft = 0; }
        else if (daysLeft <= 30) timeState = 'soon';
    }

    const state = kmState === 'due' || timeState === 'due' ? 'due'
        : kmState === 'soon' || timeState === 'soon' ? 'soon'
        : 'ok';
    return { state, dueKm, dueAt, leftKm, overdueKm, daysLeft, overdueDays };
}

/** Costo de un mantenimiento: total manual o suma de mano de obra + repuestos. */
export function maintenanceCost(entry) {
    const total = toNumber(entry?.totalCost);
    if (total != null) return total;
    const labor = toNumber(entry?.laborCost) ?? 0;
    const parts = toNumber(entry?.partsCost) ?? 0;
    return labor + parts > 0 ? round(labor + parts) : null;
}

/** Métricas agregadas y del último tramo para el perfil activo. */
export function fuelMetrics(entries = [], options = {}) {
    const segments = fuelSegments(entries, options);
    const totalKm = segments.reduce((a, s) => a + s.distanceKm, 0);
    const totalEffective = segments.reduce((a, s) => a + s.effectiveGallons, 0);
    const totalPaid = segments.reduce((a, s) => a + (s.totalPaid || 0), 0);
    const last = segments[segments.length - 1] || null;
    return {
        segments,
        count: entries.length,
        totalKm: round(totalKm, 1),
        totalEffectiveGallons: round(totalEffective, 3),
        totalPaid: round(totalPaid),
        kmPerGal: totalKm > 0 && totalEffective > 0 ? round(totalKm / totalEffective, 3) : null,
        costPerKm: totalKm > 0 && totalPaid > 0 ? round(totalPaid / totalKm, 4) : null,
        latestKmPerGal: last?.kmPerGal ?? null,
        latestCostPerKm: last?.costPerKm ?? null,
        latestPricePerGallon: last?.pricePerGallon ?? null,
        latest: last,
    };
}

function pickField(sample, names, numeric = true) {
    const fields = Array.isArray(sample?.fields) ? sample.fields : [];
    for (const name of names) {
        const gps = fields.find(f => f?.name === name && f.source === 'gps');
        const f = gps || fields.find(x => x?.name === name);
        if (!f) continue;
        const value = numeric ? toNumber(f.value) : f.value;
        if (value != null) return value;
    }
    for (const name of names) {
        const value = numeric ? toNumber(sample?.[name]) : sample?.[name];
        if (value != null) return value;
    }
    return null;
}

/**
 * Estimación en vivo (opción A): consumo base del histórico, corregido por
 * velocidad, acelerador y estado del motor. Devuelve null cuando no se puede
 * estimar (sin historial, motor apagado o corte de combustible).
 */
export function liveFuelEstimate(sample, metrics = {}, { pricePerGallon } = {}) {
    const base = toNumber(metrics.kmPerGal ?? metrics.latestKmPerGal);
    const info = { base, speed: null, throttle: null, engineState: null, factor: null, reason: null };
    if (!(base > 0)) return { ...info, kmPerGal: null, costPerKm: null, reason: 'no-history' };

    const speed = pickField(sample, SPEED_FIELDS);
    const throttle = pickField(sample, ['Throttle Position']);
    const state = pickField(sample, ['Engine State'], false);
    info.speed = speed;
    info.throttle = throttle;
    info.engineState = typeof state === 'string' ? state : null;

    const text = info.engineState || '';
    if (/parado|stopped|engine off/i.test(text)) return { ...info, kmPerGal: null, costPerKm: null, reason: 'stopped' };
    if (/corte combustible|fuel cut/i.test(text)) return { ...info, kmPerGal: null, costPerKm: null, reason: 'fuel-cut' };
    if (/ralent/i.test(text) && (speed == null || speed <= 1)) {
        return { ...info, kmPerGal: 0, costPerKm: null, reason: 'idle' };
    }

    // Multiplicadores de consumo: >1 significa más consumo (menos km/gal).
    let factor = 1;
    if (speed != null && speed >= 0) {
        if (speed < 40) factor *= 1 + clamp((40 - speed) * 0.006, 0, 0.3);
        else if (speed > 90) factor *= 1 + clamp((speed - 90) * 0.004, 0, 0.4);
    }
    if (throttle != null && throttle >= 0) factor *= 1 + clamp(Math.max(0, throttle - 25) * 0.004, 0, 0.3);
    if (/plena carga|full load/i.test(text)) factor *= 1.25;
    else if (/carga parcial|part load/i.test(text)) factor *= 1.05;
    else if (/ralent/i.test(text)) factor *= 1.1;

    factor = round(clamp(factor, 0.75, 1.6), 3);
    const kmPerGal = round(base / factor, 3);
    const price = toNumber(pricePerGallon) ?? toNumber(metrics.latestPricePerGallon);
    return {
        ...info,
        factor,
        kmPerGal,
        costPerKm: price != null && kmPerGal > 0 ? round(price / kmPerGal, 4) : null,
        reason: 'ok',
    };
}

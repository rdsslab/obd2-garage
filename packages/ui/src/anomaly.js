/**
 * Detección de anomalías de la PWA personal y buffer previo de 60 minutos.
 *
 * Las reglas v1 son las del documento de arquitectura: DTC/MIL, temperatura,
 * voltaje con motor encendido/apagado, trims de combustible, exceso de RPM y
 * pérdida de comunicación. Cada regla exige que la condición se mantenga un
 * tiempo mínimo y no repite la misma anomalía en 10 minutos.
 *
 * El `AnomalyBuffer` guarda ~1 muestra por segundo de los últimos 60 minutos
 * (valores ya normalizados, sin la columna cruda) para adjuntarlo a la
 * anomalía. El llamador decide si lo persiste en IndexedDB o solo lo usa en
 * memoria; nunca se guarda completo en localStorage.
 */

const newAnomalyId = () => {
    try {
        if (globalThis.crypto?.randomUUID) return `anom-${crypto.randomUUID()}`;
    } catch { /* ignore */ }
    return `anom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
};

export const ANOMALY_DEFAULT_MESSAGES = {
    dtc: 'La ECU registró códigos de error',
    mil: 'La luz de check engine (MIL) está encendida',
    coolant: 'Temperatura del refrigerante demasiado alta',
    voltageOff: 'Batería baja con el motor apagado',
    voltageOn: 'El sistema no carga con el motor encendido',
    fuelTrim: 'Mezcla de combustible fuera de rango',
    rpm: 'Revoluciones por encima del límite',
    linkLost: 'Se perdió la comunicación con la ECU',
    other: 'Anomalía detectada',
};

export class AnomalyBuffer {
    constructor({ minutes = 60, max = 5000, now = () => Date.now() } = {}) {
        this.minutes = minutes;
        this.max = max;
        this.now = now;
        this.items = [];
    }

    push(item) {
        if (!item) return;
        this.items.push(item);
        this._trim(Number(item.t) || this.now());
    }

    _trim(now) {
        const cutoff = now - this.minutes * 60_000;
        while (this.items.length && (Number(this.items[0].t) || now) < cutoff) this.items.shift();
        while (this.items.length > this.max) this.items.shift();
    }

    snapshot(now = this.now()) {
        this._trim(now);
        return this.items.slice();
    }

    clear() { this.items = []; }

    get size() { return this.items.length; }
}

const valueOf = (fields, names) => {
    for (const name of names) {
        const field = fields.find(f => f?.name === name);
        if (!field) continue;
        const n = Number(field.value);
        if (Number.isFinite(n)) return n;
    }
    return null;
};

/** Reduce una muestra viva a los valores que usan las reglas. */
export function normalizeSample(sample) {
    const fields = Array.isArray(sample?.fields) ? sample.fields : [];
    const rpm = valueOf(fields, ['Engine RPM']);
    const coolantC = valueOf(fields, ['Coolant Temp', 'Coolant Temperature']);
    const voltage = valueOf(fields, ['Battery Voltage (ECU)', 'Battery Voltage (ELM327)']);
    const stft = valueOf(fields, [
        'Short Term Fuel Trim Bank 1', 'Short-Term Fuel Trim (lambda ctrl)',
        'Short Term Fuel Trim (Bank 1)',
    ]);
    const ltft = valueOf(fields, [
        'Long Term Fuel Trim Bank 1', 'Long-Term Fuel Trim Bank 1',
        'Long-Term Fuel Trim', 'Long Term Fuel Trim (Bank 1)',
    ]);
    const milField = fields.find(f => f?.name === 'Monitor Status (MIL / Check Engine)');
    const mil = milField?.value && typeof milField.value === 'object'
        ? !!milField.value.milOn
        : typeof milField?.value === 'boolean' ? milField.value : null;
    return {
        rpm,
        coolantC,
        voltage,
        stft,
        ltft,
        mil,
        engineOn: rpm != null ? rpm > 400 : null,
    };
}

export class AnomalyMonitor {
    constructor({
        now = () => Date.now(),
        sink = () => {},
        bufferMinutes = 60,
        antiDuplicateMs = 10 * 60_000,
        thresholds = {},
    } = {}) {
        this.now = now;
        this.sink = sink;
        this.antiDuplicateMs = antiDuplicateMs;
        this.thresholds = {
            coolantC: 105,
            coolantHoldMs: 30_000,
            voltageOff: 11.8,
            voltageOn: 13.0,
            voltageHoldMs: 60_000,
            trimPct: 20,
            trimHoldMs: 60_000,
            redline: 5500,
            rpmHoldMs: 2_000,
            ...thresholds,
        };
        this.buffer = new AnomalyBuffer({ minutes: bufferMinutes, now });
        this.pending = new Map();
        this.lastFired = new Map();
        this.anomalies = [];
        this._lastBufferPush = -Infinity;
    }

    _condition(rule, t, active, { severity, value = null, message, holdMs }) {
        if (!active) { this.pending.delete(rule); return null; }
        const since = this.pending.get(rule);
        if (since == null) { this.pending.set(rule, t); return null; }
        if (t - since < holdMs) return null;
        return this.fire(rule, t, { severity, value, message });
    }

    /** Procesa una muestra viva (`{t, fields:[{name,value,unit}]}`). */
    sample(sample) {
        const t = Number(sample?.t) || this.now();
        const values = normalizeSample(sample);
        if (t - this._lastBufferPush >= 1000) {
            this._lastBufferPush = t;
            this.buffer.push({ t, values });
        }

        const th = this.thresholds;
        const fired = [];
        const add = (a) => { if (a) fired.push(a); };

        add(this._condition('coolant', t, values.coolantC != null && values.coolantC >= th.coolantC, {
            severity: 'high', value: values.coolantC,
            message: `${ANOMALY_DEFAULT_MESSAGES.coolant} (${values.coolantC} °C)`,
            holdMs: th.coolantHoldMs,
        }));
        add(this._condition('voltageOff', t,
            values.engineOn === false && values.voltage != null && values.voltage < th.voltageOff, {
            severity: 'warning', value: values.voltage,
            message: `${ANOMALY_DEFAULT_MESSAGES.voltageOff} (${values.voltage} V)`,
            holdMs: th.voltageHoldMs,
        }));
        add(this._condition('voltageOn', t,
            values.engineOn === true && values.voltage != null && values.voltage < th.voltageOn, {
            severity: 'high', value: values.voltage,
            message: `${ANOMALY_DEFAULT_MESSAGES.voltageOn} (${values.voltage} V)`,
            holdMs: th.voltageHoldMs,
        }));
        const trim = values.stft != null || values.ltft != null
            ? Math.max(Math.abs(values.stft ?? 0), Math.abs(values.ltft ?? 0)) : null;
        add(this._condition('fuelTrim', t, trim != null && trim > th.trimPct, {
            severity: 'warning', value: trim,
            message: `${ANOMALY_DEFAULT_MESSAGES.fuelTrim} (${Math.round(trim ?? 0)} %)`,
            holdMs: th.trimHoldMs,
        }));
        add(this._condition('rpm', t, values.rpm != null && values.rpm > th.redline, {
            severity: 'high', value: values.rpm,
            message: `${ANOMALY_DEFAULT_MESSAGES.rpm} (${Math.round(values.rpm ?? 0)} RPM)`,
            holdMs: th.rpmHoldMs,
        }));
        return fired;
    }

    /** Resultado de una lectura de DTC: los códigos y MIL disparan al instante. */
    dtcs(result, t = this.now()) {
        const list = Array.isArray(result?.dtcs) ? result.dtcs : [];
        if (!list.length) return [];
        const codes = list.map(d => d.code || d).filter(Boolean);
        const mil = !!result?.milOn || list.some(d => d?.milOn);
        const fired = [];
        const dtc = this.fire('dtc', t, {
            severity: 'high', value: codes.join(', '),
            message: `${ANOMALY_DEFAULT_MESSAGES.dtc}: ${codes.join(', ')}`,
        });
        if (dtc) fired.push(dtc);
        if (mil) {
            const a = this.fire('mil', t, {
                severity: 'critical', value: codes.join(', '),
                message: ANOMALY_DEFAULT_MESSAGES.mil,
            });
            if (a) fired.push(a);
        }
        return fired;
    }

    /** Estado del enlace con la ECU. */
    link(ok, t = this.now()) {
        if (ok) return null;
        return this.fire('linkLost', t, {
            severity: 'warning',
            message: ANOMALY_DEFAULT_MESSAGES.linkLost,
        });
    }

    /** Reutiliza las alertas ya evaluadas por el AlertEngine del core. */
    alert(event, t = this.now()) {
        if (event?.type !== 'raise') return null;
        const map = {
            overheat: 'coolant', lowBattery: 'voltageOff', noCharge: 'voltageOn',
            overRev: 'rpm', linkLost: 'linkLost', newDtc: 'dtc',
        };
        const rule = map[event.id];
        if (!rule) return null;
        return this.fire(rule, t, {
            severity: event.severity === 'critical' ? 'critical' : event.severity === 'info' ? 'info' : 'high',
            value: event.value ?? null,
            message: event.message || ANOMALY_DEFAULT_MESSAGES[rule],
        });
    }

    /** Registra la anomalía una sola vez por regla y ventana anti-duplicados. */
    fire(rule, t = this.now(), { severity = 'warning', value = null, message = null } = {}) {
        const last = this.lastFired.get(rule);
        if (last != null && t - last < this.antiDuplicateMs) return null;
        this.lastFired.set(rule, t);
        const anomaly = {
            id: newAnomalyId(),
            rule,
            severity,
            value,
            message: message || ANOMALY_DEFAULT_MESSAGES[rule] || ANOMALY_DEFAULT_MESSAGES.other,
            createdAt: t,
            snapshot: this.buffer.snapshot(t),
        };
        this.anomalies.push(anomaly);
        try { this.sink(anomaly); } catch { /* the caller's sink must not break detection */ }
        return anomaly;
    }

    resetRules() {
        this.pending.clear();
        this.lastFired.clear();
    }

    /** Olvida las condiciones en curso pero mantiene la ventana anti-duplicados. */
    resetPending() { this.pending.clear(); }

    get snapshot() { return this.buffer.snapshot(); }
}

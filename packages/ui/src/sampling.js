/**
 * Agregados de 1 minuto para las grabaciones.
 *
 * Los registros del `TripRecorder` son compactos: los nombres de las columnas
 * llegan en los eventos `{k:'u', units}` y cada muestra `{k:'s', v:[...]}`
 * sigue ese orden. Este agregador reutiliza esa estructura y produce, por
 * minuto y por sensor, mínimo, máximo, promedio y cantidad de muestras.
 *
 * No toca IndexedDB: el llamador decide dónde guardar los agregados.
 */
export const MINUTE_MS = 60_000;

const r3 = (value) => Math.round(value * 1000) / 1000;

export class MinuteAggregator {
    constructor({ bucketMs = MINUTE_MS } = {}) {
        this.bucketMs = bucketMs > 0 ? bucketMs : MINUTE_MS;
        this.columns = [];
        this.units = [];
        this.current = null;
        this.completed = [];
    }

    /** Procesa un registro del grabador. Devuelve true si fue una muestra. */
    add(record) {
        if (!record || typeof record !== 'object') return false;
        if (record.k === 'u' && record.units && typeof record.units === 'object') {
            for (const [name, unit] of Object.entries(record.units)) {
                if (this.columns.includes(name)) continue;
                this.columns.push(name);
                this.units.push(String(unit || ''));
            }
            return false;
        }
        if (record.k !== 's' || !Array.isArray(record.v)) return false;

        const t = Number(record.t);
        const bucket = Math.floor((Number.isFinite(t) ? t : Date.now()) / this.bucketMs) * this.bucketMs;
        if (!this.current || this.current.minute !== bucket) {
            if (this.current) this.completed.push(this.current);
            this.current = { minute: bucket, samples: 0, fields: {} };
        }
        this.current.samples++;
        record.v.forEach((value, i) => {
            if (typeof value !== 'number' || !Number.isFinite(value)) return;
            const name = this.columns[i];
            if (!name) return;
            const field = this.current.fields[name]
                || (this.current.fields[name] = { min: value, max: value, sum: 0, count: 0, unit: this.units[i] || '' });
            if (value < field.min) field.min = value;
            if (value > field.max) field.max = value;
            field.sum += value;
            field.count++;
        });
        return true;
    }

    /** Convierte los acumuladores internos al formato que se guarda. */
    static _format(bucket) {
        const fields = {};
        for (const [name, field] of Object.entries(bucket.fields)) {
            fields[name] = {
                min: r3(field.min),
                max: r3(field.max),
                avg: field.count ? r3(field.sum / field.count) : null,
                unit: field.unit,
                count: field.count,
            };
        }
        return { minute: bucket.minute, samples: bucket.samples, fields };
    }

    /** Devuelve los minutos ya cerrados (no incluye el minuto en curso). */
    drain() {
        const done = this.completed;
        this.completed = [];
        return done.map(MinuteAggregator._format);
    }

    /** Cierra el minuto en curso; se usa al detener o rotar la grabación. */
    finish() {
        if (this.current) this.completed.push(this.current);
        this.current = null;
        const done = this.completed;
        this.completed = [];
        return done.map(MinuteAggregator._format);
    }

    reset() {
        this.columns = [];
        this.units = [];
        this.current = null;
        this.completed = [];
    }

    get pending() { return this.completed.length + (this.current ? 1 : 0); }
}

/** Atajo para agregar una lista completa de registros (pruebas/importación). */
export function aggregateRecords(records, options) {
    const aggregator = new MinuteAggregator(options);
    for (const record of Array.isArray(records) ? records : []) aggregator.add(record);
    return aggregator.finish();
}

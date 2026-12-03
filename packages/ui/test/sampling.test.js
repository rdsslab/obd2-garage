import test from 'node:test';
import assert from 'node:assert/strict';
import { MinuteAggregator, MINUTE_MS, aggregateRecords } from '../src/sampling.js';

const T = Date.parse('2026-06-01T12:00:00Z');

function recorderRecords() {
    return [
        { k: 'u', t: T, units: { 'Engine RPM': 'RPM', 'Coolant Temp': '°C' } },
        { k: 's', t: T, v: [800, 90] },
        { k: 's', t: T + 1000, v: [1200, 92] },
        { k: 's', t: T + 2000, v: [1000, 91] },
        { k: 's', t: T + 60_000, v: [900, 93] },
    ];
}

test('agrega por minuto mínimo, máximo y promedio', () => {
    const rows = aggregateRecords(recorderRecords());
    assert.equal(rows.length, 2);
    assert.equal(rows[0].minute, T);
    assert.equal(rows[0].samples, 3);
    assert.equal(rows[0].fields['Engine RPM'].min, 800);
    assert.equal(rows[0].fields['Engine RPM'].max, 1200);
    assert.equal(rows[0].fields['Engine RPM'].avg, 1000);
    assert.equal(rows[0].fields['Engine RPM'].unit, 'RPM');
    assert.equal(rows[0].fields['Coolant Temp'].avg, 91);
    assert.equal(rows[1].samples, 1);
});

test('los minutos cerrados se drenan sin perder el minuto en curso', () => {
    const agg = new MinuteAggregator();
    recorderRecords().forEach(r => agg.add(r));
    const drained = agg.drain();
    assert.equal(drained.length, 1);
    assert.equal(drained[0].minute, T);
    assert.equal(agg.pending, 1);
    const final = agg.finish();
    assert.equal(final.length, 1);
    assert.equal(final[0].minute, T + MINUTE_MS);
    assert.equal(agg.pending, 0);
});

test('ignora columnas desconocidas y valores no numéricos', () => {
    const agg = new MinuteAggregator();
    agg.add({ k: 'u', t: T, units: { 'Engine RPM': 'RPM' } });
    agg.add({ k: 's', t: T, v: [null] });
    agg.add({ k: 's', t: T + 100, v: ['x'] });
    agg.add({ k: 'e', t: T, ev: 'start' });
    const rows = agg.finish();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].samples, 2);
    assert.deepEqual(rows[0].fields, {});
});

test('una muestra sin tiempo usa el reloj actual y no rompe', () => {
    const agg = new MinuteAggregator();
    agg.add({ k: 'u', t: 0, units: { A: '' } });
    assert.equal(agg.add({ k: 's', v: [1] }), true);
    assert.equal(agg.finish()[0].fields.A.avg, 1);
});

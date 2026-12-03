import test from 'node:test';
import assert from 'node:assert/strict';
import { AnomalyBuffer, AnomalyMonitor, normalizeSample } from '../src/anomaly.js';

const T = Date.parse('2026-06-01T12:00:00Z');
const MIN = 60_000;

const sample = (values, t = T) => ({
    t,
    fields: Object.entries(values).map(([name, value]) => ({ name, value, unit: '' })),
});

function monitor(options = {}) {
    const fired = [];
    const m = new AnomalyMonitor({ now: () => T, sink: a => fired.push(a), ...options });
    return { m, fired };
}

test('normaliza los nombres de sensor del core', () => {
    const v = normalizeSample(sample({
        'Engine RPM': 1500,
        'Coolant Temp': 96,
        'Battery Voltage (ECU)': 13.9,
        'Short-Term Fuel Trim (lambda ctrl)': -4,
        'Long-Term Fuel Trim Bank 1': 6,
    }));
    assert.equal(v.rpm, 1500);
    assert.equal(v.coolantC, 96);
    assert.equal(v.voltage, 13.9);
    assert.equal(v.stft, -4);
    assert.equal(v.ltft, 6);
    assert.equal(v.engineOn, true);
});

test('el sobrecalentamiento exige 30 segundos y se registra una vez', () => {
    const { m, fired } = monitor();
    m.sample(sample({ 'Engine RPM': 900, 'Coolant Temp': 108 }, T));
    m.sample(sample({ 'Engine RPM': 900, 'Coolant Temp': 108 }, T + 29_000));
    assert.equal(fired.length, 0);
    m.sample(sample({ 'Engine RPM': 900, 'Coolant Temp': 108 }, T + 30_000));
    assert.equal(fired.length, 1);
    assert.equal(fired[0].rule, 'coolant');
    assert.equal(fired[0].severity, 'high');
    assert.equal(fired[0].value, 108);
    m.sample(sample({ 'Engine RPM': 900, 'Coolant Temp': 109 }, T + 31_000));
    assert.equal(fired.length, 1, 'no repite dentro de 10 minutos');
});

test('distingue batería baja con motor apagado y falta de carga en marcha', () => {
    const off = monitor();
    off.m.sample(sample({ 'Engine RPM': 0, 'Battery Voltage (ECU)': 11.5 }, T));
    off.m.sample(sample({ 'Engine RPM': 0, 'Battery Voltage (ECU)': 11.5 }, T + MIN - 1));
    assert.equal(off.fired.length, 0);
    off.m.sample(sample({ 'Engine RPM': 0, 'Battery Voltage (ECU)': 11.5 }, T + MIN));
    assert.equal(off.fired[0].rule, 'voltageOff');
    assert.equal(off.fired[0].severity, 'warning');

    const on = monitor();
    on.m.sample(sample({ 'Engine RPM': 900, 'Battery Voltage (ECU)': 12.5 }, T));
    on.m.sample(sample({ 'Engine RPM': 900, 'Battery Voltage (ECU)': 12.5 }, T + MIN));
    assert.equal(on.fired[0].rule, 'voltageOn');
    assert.equal(on.fired[0].severity, 'high');
});

test('los trims fuera de ±20 % se sostienen 60 segundos', () => {
    const { m, fired } = monitor();
    m.sample(sample({ 'Engine RPM': 900, 'Short-Term Fuel Trim (lambda ctrl)': 25 }, T));
    m.sample(sample({ 'Engine RPM': 900, 'Short-Term Fuel Trim (lambda ctrl)': 25 }, T + MIN - 1));
    assert.equal(fired.length, 0);
    m.sample(sample({ 'Engine RPM': 900, 'Short-Term Fuel Trim (lambda ctrl)': 25 }, T + MIN));
    assert.equal(fired[0].rule, 'fuelTrim');
    assert.equal(fired[0].value, 25);
});

test('revoluciones por encima del corte y pérdida de enlace', () => {
    const { m, fired } = monitor();
    m.sample(sample({ 'Engine RPM': 6000 }, T));
    m.sample(sample({ 'Engine RPM': 6000 }, T + 2000));
    assert.equal(fired[0].rule, 'rpm');
    assert.equal(m.link(false, T + 3000).rule, 'linkLost');
    assert.equal(m.link(true, T + 4000), null);
});

test('una lectura de DTC genera anomalía y MIL crítica', () => {
    const { m, fired } = monitor();
    m.dtcs({ dtcs: [{ code: 'P0301', milOn: true }, { code: 'P0420' }] }, T);
    assert.deepEqual(fired.map(a => a.rule), ['dtc', 'mil']);
    assert.equal(fired[1].severity, 'critical');
    assert.equal(fired[0].value, 'P0301, P0420');
    // Sin códigos no hay anomalía.
    assert.deepEqual(m.dtcs({ dtcs: [] }, T + 1), []);
});

test('las alertas del motor de alertas se reutilizan sin duplicar', () => {
    const { m, fired } = monitor();
    m.alert({ type: 'raise', id: 'overheat', severity: 'critical', value: 110, message: 'caliente' }, T);
    m.alert({ type: 'raise', id: 'overheat', severity: 'critical', value: 111 }, T + 1000);
    assert.equal(fired.length, 1);
    assert.equal(fired[0].rule, 'coolant');
    assert.equal(fired[0].severity, 'critical');
});

test('el buffer conserva solo los últimos 60 minutos y ~1 muestra por segundo', () => {
    const buffer = new AnomalyBuffer({ minutes: 60, now: () => T });
    buffer.push({ t: T - 61 * MIN });
    buffer.push({ t: T - 30 * MIN });
    buffer.push({ t: T });
    assert.deepEqual(buffer.snapshot(T).map(x => x.t), [T - 30 * MIN, T]);

    const { m } = monitor();
    for (let i = 0; i < 10; i++) m.sample(sample({ 'Engine RPM': 800 }, T + i * 100));
    assert.equal(m.snapshot.length, 1);
});

test('la anomalía adjunta la foto del buffer previo', () => {
    const { m, fired } = monitor();
    m.sample(sample({ 'Engine RPM': 900 }, T - 2 * MIN));
    m.sample(sample({ 'Engine RPM': 900, 'Coolant Temp': 106 }, T));
    m.sample(sample({ 'Engine RPM': 900, 'Coolant Temp': 106 }, T + 30_000));
    assert.equal(fired.length, 1);
    assert.ok(fired[0].snapshot.length >= 2);
    assert.ok('coolantC' in fired[0].snapshot.at(-1).values);
});

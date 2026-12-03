import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DAY_MS, RETENTION_DEFAULTS, extendRetention, loadRetention, normalizeRetention,
    oldestTime, partitionByAge, retentionStatus, saveRetention,
} from '../src/retention.js';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
}

const NOW = Date.parse('2026-06-01T12:00:00Z');

test('normaliza la retención con valores por defecto y límites', () => {
    assert.deepEqual(normalizeRetention(null), { ...RETENTION_DEFAULTS, updatedAt: null });
    const custom = normalizeRetention({ windowDays: 30, warnDays: -4, aggregateDays: '12', dtcDays: 0 });
    assert.equal(custom.windowDays, 30);
    assert.equal(custom.warnDays, 0);
    assert.equal(custom.aggregateDays, 12);
    assert.equal(custom.dtcDays, 1);
});

test('guarda y recupera la configuración tolerando JSON roto', () => {
    const storage = new MemoryStorage();
    saveRetention(storage, { windowDays: 45, warnDays: 2 });
    assert.equal(loadRetention(storage).windowDays, 45);
    assert.equal(loadRetention(storage).warnDays, 2);
    storage.setItem('obd.retention.v1', '{roto');
    assert.equal(loadRetention(storage).windowDays, RETENTION_DEFAULTS.windowDays);
});

test('la prórroga suma 15 días y se puede repetir sin tope', () => {
    let settings = normalizeRetention(null);
    settings = extendRetention(settings, { now: NOW });
    assert.equal(settings.windowDays, 30);
    settings = extendRetention(settings);
    assert.equal(settings.windowDays, 45);
    assert.equal(extendRetention(settings, { days: 0 }).windowDays, 45);
});

test('el estado avisa a los 3 días y el día anterior, y vence al cumplirse', () => {
    const day = (n) => NOW - n * DAY_MS;
    assert.equal(retentionStatus({ oldestAt: day(1), now: NOW }).level, 'ok');
    assert.equal(retentionStatus({ oldestAt: day(12), now: NOW }).level, 'soon');
    assert.equal(retentionStatus({ oldestAt: day(14), now: NOW }).level, 'last');
    assert.equal(retentionStatus({ oldestAt: day(15), now: NOW }).level, 'expired');
    assert.equal(retentionStatus({ oldestAt: day(16), now: NOW }).level, 'expired');
    assert.equal(retentionStatus({ oldestAt: null, now: NOW }).level, 'empty');
    const soon = retentionStatus({ oldestAt: day(12), now: NOW });
    assert.equal(soon.daysLeft, 3);
    assert.equal(soon.ageDays, 12);
});

test('separa por antigüedad y conserva los registros sin fecha', () => {
    const items = [
        { id: 'viejo', at: NOW - 16 * DAY_MS },
        { id: 'limite', at: NOW - 15 * DAY_MS },
        { id: 'nuevo', at: NOW - 2 * DAY_MS },
        { id: 'sin-fecha' },
    ];
    const { kept, removed } = partitionByAge(items, { now: NOW, days: 15, getTime: x => x.at });
    assert.deepEqual(removed.map(x => x.id), ['viejo']);
    assert.deepEqual(kept.map(x => x.id), ['limite', 'nuevo', 'sin-fecha']);
    assert.equal(oldestTime(items, x => x.at), NOW - 16 * DAY_MS);
});

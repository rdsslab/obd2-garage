import test from 'node:test';
import assert from 'node:assert/strict';
import { OUTBOX_KEY, Outbox } from '../src/outbox.js';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
}

test('encola operaciones y no duplica el mismo opId', () => {
    const outbox = new Outbox(new MemoryStorage());
    const op = outbox.enqueue({ opId: 'op-1', entity: 'fuel_entry', action: 'upsert', profileId: 'veh-1', payload: { id: 'f1' } });
    assert.equal(op.opId, 'op-1');
    outbox.enqueue({ opId: 'op-1', entity: 'fuel_entry', payload: { id: 'f1' } });
    assert.equal(outbox.size(), 1);
    assert.equal(outbox.list()[0].profileId, 'veh-1');
    assert.equal(outbox.stats().pending, 1);
});

test('valida entidad y acción', () => {
    const outbox = new Outbox(new MemoryStorage());
    assert.throws(() => outbox.enqueue({ entity: 'Fuel Entry' }), /Entidad/);
    assert.throws(() => outbox.enqueue({ entity: 'fuel', action: 'update' }), /Acción/);
});

test('reconoce operaciones enviadas y cuenta fallos', () => {
    const outbox = new Outbox(new MemoryStorage());
    outbox.enqueue({ opId: 'a', entity: 'expense' });
    outbox.enqueue({ opId: 'b', entity: 'expense' });
    outbox.fail('b', 'sin red');
    const failed = outbox.list().find(op => op.opId === 'b');
    assert.equal(failed.attempts, 1);
    assert.equal(failed.lastError, 'sin red');
    assert.equal(outbox.stats().failed, 1);
    assert.equal(outbox.ack(['a']), 1);
    assert.deepEqual(outbox.list().map(op => op.opId), ['b']);
    assert.equal(outbox.ack('b'), 1);
    assert.equal(outbox.size(), 0);
});

test('persiste en el almacenamiento y respeta el límite', () => {
    const storage = new MemoryStorage();
    const first = new Outbox(storage, { limit: 2 });
    first.enqueue({ opId: '1', entity: 'a' });
    first.enqueue({ opId: '2', entity: 'b' });
    first.enqueue({ opId: '3', entity: 'c' });
    assert.deepEqual(first.list().map(op => op.opId), ['2', '3']);
    assert.ok(storage.getItem(OUTBOX_KEY).includes('"opId":"3"'));
    const second = new Outbox(storage);
    assert.deepEqual(second.list().map(op => op.opId), ['2', '3']);
});

test('tolera almacenamiento roto y permite limpiar', () => {
    const storage = new MemoryStorage();
    storage.setItem(OUTBOX_KEY, '{roto');
    const outbox = new Outbox(storage);
    assert.equal(outbox.size(), 0);
    outbox.enqueue({ entity: 'fuel' });
    outbox.clear();
    assert.equal(outbox.size(), 0);
    assert.equal(outbox.stats().pending, 0);
});

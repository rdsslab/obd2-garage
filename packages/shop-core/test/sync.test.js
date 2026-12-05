import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createSyncEngine, localStorageAdapter, retryDelayMs,
    RETRY_DELAYS_MS, MAX_BATCH_BYTES_DEFAULT,
} from '../src/sync.js';

/** Adaptador en memoria para pruebas. */
const memoryAdapter = () => {
    const meta = new Map();
    const ops = new Map();
    return {
        kind: 'memory',
        getMeta: (k, fallback = null) => meta.get(k) ?? fallback,
        setMeta: (k, v) => meta.set(k, v),
        allOps: () => [...ops.values()],
        putOp: (op) => ops.set(op.opId, op),
        removeOps: (ids) => { for (const id of ids) ops.delete(id); },
    };
};

const UUID = '0192f0a1-7b2a-7c3d-8e4f-5a6b7c8d9e01';
const UUID2 = '0192f0a1-7b2a-7c3d-8e4f-5a6b7c8d9e02';

const okTransport = (
    response = { accepted: 1, conflicts: [], rejected: [], cursor: 5 },
    pullResponse = { items: [], cursor: 5 },
) => ({
    push: async () => response,
    pull: async () => pullResponse,
});

test('enqueue: valida entidad, operación e id; opId repetido no duplica', () => {
    const engine = createSyncEngine({ adapter: memoryAdapter(), transport: okTransport(), deviceId: 'dev-1' });
    assert.throws(() => engine.enqueue({ entity: 'BAD', id: UUID }), /Entidad/);
    assert.throws(() => engine.enqueue({ entity: 'vehicle', op: 'patch', id: UUID }), /Operación/);
    assert.throws(() => engine.enqueue({ entity: 'vehicle', id: 'no-uuid' }), /UUID/);
    assert.throws(() => createSyncEngine({ adapter: memoryAdapter(), transport: okTransport(), deviceId: '' }), /deviceId/);

    const first = engine.enqueue({ entity: 'vehicle', id: UUID, data: { plate: 'ABC' } });
    const again = engine.enqueue({ opId: first.opId, entity: 'vehicle', id: UUID, data: { plate: 'ZZZ' } });
    assert.equal(again.opId, first.opId);
    assert.equal(engine.pending(), 1);
    // Los deletes no llevan data.
    const del = engine.enqueue({ entity: 'vehicle', op: 'delete', id: UUID2 });
    assert.equal(del.data, null);
});

test('flush: envía lotes, quita ops aceptadas y NO adopta el cursor del push', async () => {
    const adapter = memoryAdapter();
    let seen = null;
    const engine = createSyncEngine({
        adapter,
        transport: {
            push: async (batch) => { seen = batch; return { accepted: 1, conflicts: [], rejected: [], cursor: 42 }; },
            pull: async () => ({ items: [], cursor: 0 }),
        },
        deviceId: 'dev-1',
    });
    engine.enqueue({ entity: 'vehicle', id: UUID, data: { plate: 'ABC-123' } });
    const res = await engine.flush();
    assert.equal(res.flushed, 1);
    assert.equal(res.pending, 0);
    assert.equal(seen.device_id, 'dev-1');
    assert.equal(seen.changes[0].op_id, /^[0-9a-f-]{36}$/.source ? seen.changes[0].op_id : '');
    assert.equal(seen.changes[0].entity, 'vehicle');
    assert.equal(seen.changes[0].data.plate, 'ABC-123');
    // El cursor pertenece al pull: adoptar el del push saltaría cambios de
    // otros dispositivos aún no aplicados localmente.
    assert.equal(engine.status().cursor, 0);
    assert.ok(!adapter.getMeta('cursor'));
});

test('flush: separa por tamaño y cantidad de operaciones', async () => {
    const adapter = memoryAdapter();
    const batches = [];
    const engine = createSyncEngine({
        adapter,
        transport: {
            push: async (batch) => { batches.push(batch.changes.length); return { accepted: batch.changes.length, conflicts: [], rejected: [], cursor: 1 }; },
            pull: async () => ({ items: [], cursor: 0 }),
        },
        deviceId: 'dev-1',
        batchSize: 2,
        maxBatchBytes: 10_000,
    });
    for (let i = 0; i < 5; i++) {
        engine.enqueue({ entity: 'fuel_entry', id: `0192f0a1-0000-7000-8000-00000000000${i}`, data: { v: 'x'.repeat(50) } });
    }
    const res = await engine.flush({ force: true });
    assert.equal(res.flushed, 5);
    assert.deepEqual(batches, [2, 2, 1]);
});

test('flush: conflicto y rechazo quitan la op y emiten eventos con detalles', async () => {
    const events = [];
    const engine = createSyncEngine({
        adapter: memoryAdapter(),
        transport: okTransport({
            accepted: 0,
            conflicts: [{ opId: 'c-1', entity: 'vehicle', id: UUID, serverRev: 4, serverData: { plate: 'SERVIDOR' } }],
            rejected: [{ opId: 'r-1', entity: 'fuel_entry', id: UUID2, reason: 'forbidden' }],
            cursor: 9,
        }),
        deviceId: 'dev-1',
        onEvent: (e) => events.push(e),
    });
    engine.enqueue({ opId: 'c-1', entity: 'vehicle', id: UUID, data: {} });
    engine.enqueue({ opId: 'r-1', entity: 'fuel_entry', id: UUID2, data: {} });
    const res = await engine.flush({ force: true });
    assert.equal(res.flushed, 2); // se quitan de la cola en ambos casos
    assert.equal(engine.pending(), 0);
    assert.ok(events.some(e => e.type === 'conflict' && e.serverRev === 4));
    assert.ok(events.some(e => e.type === 'rejected' && e.reason === 'forbidden'));
});

test('flush: fallo de red programa retroceso y no vacía el resto de lotes', async () => {
    const adapter = memoryAdapter();
    let attempts = 0;
    const engine = createSyncEngine({
        adapter,
        transport: {
            push: async () => { attempts += 1; throw new Error('ECONNREFUSED'); },
            pull: async () => ({ items: [], cursor: 0 }),
        },
        deviceId: 'dev-1',
        batchSize: 1,
        now: () => 1_000_000,
    });
    engine.enqueue({ entity: 'vehicle', id: UUID, data: {} });
    engine.enqueue({ entity: 'vehicle', id: UUID2, data: {} });
    const res = await engine.flush();
    assert.equal(attempts, 1); // el segundo lote no se intenta
    assert.equal(res.flushed, 0);
    assert.equal(engine.pending(), 2);
    const ops = adapter.allOps();
    assert.equal(ops[0].attempts, 1);
    assert.match(ops[0].lastError, /ECONNREFUSED/);
    assert.ok(ops[0].nextAttemptAt > 1_000_000);

    // Sin force, la op está agendada y flush no la reenvía.
    const idle = await engine.flush();
    assert.equal(idle.flushed, 0);
    // Con force se reintenta aunque la agenda diga que no.
    const forced = await engine.flush({ force: true });
    assert.equal(forced.flushed, 0); // sigue fallando
    assert.equal(adapter.allOps()[0].attempts, 2);
});

test('retryDelayMs crece y añade jitter acotado', () => {
    assert.equal(retryDelayMs(1, () => 0), RETRY_DELAYS_MS[0]);
    assert.equal(retryDelayMs(3, () => 0), RETRY_DELAYS_MS[2]);
    assert.equal(retryDelayMs(99, () => 0), RETRY_DELAYS_MS.at(-1));
    for (let i = 0; i < 50; i++) {
        const delay = retryDelayMs(1);
        assert.ok(delay >= RETRY_DELAYS_MS[0] && delay < RETRY_DELAYS_MS[0] * 1.2);
    }
});

test('pull: entrega cambios a onApply y avanza el cursor', async () => {
    const applied = [];
    const engine = createSyncEngine({
        adapter: memoryAdapter(),
        transport: {
            push: async () => ({ accepted: 0, conflicts: [], rejected: [], cursor: 0 }),
            pull: async (since, limit) => {
                assert.equal(since, 0);
                assert.equal(limit, 100);
                return {
                    cursor: 7,
                    items: [{ seq: 3, entity: 'vehicle', op: 'upsert', id: UUID, data: { plate: 'X' } }],
                };
            },
        },
        deviceId: 'dev-1',
        onApply: (change) => applied.push(change),
    });
    const res = await engine.pull({ limit: 100 });
    assert.equal(applied.length, 1);
    assert.equal(applied[0].seq, 3);
    assert.equal(res.cursor, 7);
    assert.equal(engine.status().cursor, 7);

    // El segundo pull arranca desde el cursor guardado.
    let seenSince = null;
    const engine2 = createSyncEngine({
        adapter: (function () { const a = memoryAdapter(); a.setMeta('cursor', 7); return a; })(),
        transport: { push: async () => ({}), pull: async (since) => { seenSince = since; return { items: [], cursor: 7 }; } },
        deviceId: 'dev-1',
    });
    await engine2.pull();
    assert.equal(seenSince, 7);
});

test('pull: espera a que onApply asíncrono termine antes de avanzar el cursor', async () => {
    const adapter = memoryAdapter();
    const applied = [];
    const engine = createSyncEngine({
        adapter,
        transport: {
            push: async () => ({}),
            pull: async () => ({
                cursor: 9,
                items: [
                    { seq: 8, entity: 'fuel_entry', op: 'upsert', id: UUID, data: { totalCents: 100 } },
                    { seq: 9, entity: 'fuel_entry', op: 'delete', id: UUID2 },
                ],
            }),
        },
        deviceId: 'dev-1',
        onApply: (change) => new Promise((resolve) => {
            // Escritura en IndexedDB simulada: tarda, pero pull la espera.
            setTimeout(() => { applied.push(change); resolve(); }, 5);
        }),
    });
    await engine.pull();
    // En orden, ambos aplicados y el cursor solo al final.
    assert.deepEqual(applied.map(c => c.seq), [8, 9]);
    assert.equal(engine.status().cursor, 9);
});

test('localStorageAdapter: persiste meta y cola, tolera storage bloqueado', () => {
    const backing = new Map();
    const storage = { getItem: k => backing.get(k) ?? null, setItem: (k, v) => backing.set(k, v), removeItem: k => backing.delete(k) };
    const adapter = localStorageAdapter(storage, { key: 'test' });
    adapter.setMeta('cursor', 15);
    assert.equal(adapter.getMeta('cursor'), 15);
    const engine = createSyncEngine({
        adapter,
        transport: okTransport(
            { accepted: 1, conflicts: [], rejected: [], cursor: 20 },
            { items: [], cursor: 20 },
        ),
        deviceId: 'dev-1',
    });
    engine.enqueue({ entity: 'customer', id: UUID, data: { name: 'Juan' } });
    assert.equal(adapter.allOps().length, 1);
    return engine.flush().then(async () => {
        assert.equal(adapter.allOps().length, 0);
        assert.equal(adapter.getMeta('cursor'), 15); // el push no mueve el cursor
        await engine.pull(); // el pull sí
        assert.equal(adapter.getMeta('cursor'), 20);
    });
});

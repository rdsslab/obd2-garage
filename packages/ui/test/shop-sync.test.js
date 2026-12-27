import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Cola de subida al taller: se prueba con `fetch` simulado y localStorage en
 * memoria, sin navegador ni servidor real. Lo que importa es el contrato:
 * idempotencia, permiso granular, vehículo correcto y nada se pierde sin red.
 */
class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
    setItem(key, value) { this.map.set(key, String(value)); }
    removeItem(key) { this.map.delete(key); }
    clear() { this.map.clear(); }
}

const storage = new MemoryStorage();
globalThis.localStorage = storage;
const { SHOP_LINK_KEY } = await import('../src/shop-link.js');
const { startShopSync, SHOP_OUTBOX_KEY } = await import('../src/shop-sync.js');

const link = (permissions) => storage.setItem(SHOP_LINK_KEY, JSON.stringify({
    server: 'http://shop.test',
    token: 'link-token',
    link: { id: 'lnk-1', permissions },
    vehicle: { id: 'veh-1', plate: 'ABC123' },
    org: { id: 'org-1', name: 'Taller' },
}));

const clean = () => { storage.clear(); globalThis.fetch = undefined; };
const outbox = () => JSON.parse(storage.getItem(SHOP_OUTBOX_KEY) || '[]');
const ok = (body) => new Response(JSON.stringify(body), {
    status: 200, headers: { 'content-type': 'application/json' },
});

const dtcLog = (extra = {}) => ({
    id: 'dtc-local-1', profileId: 'veh-1', createdAt: Date.parse('2026-03-01T10:00:00Z'),
    source: 'elm', dtcs: [{ code: 'P0300', present: true, milOn: true }],
    errors: [], ...extra,
});

test('dtc y anomalías se encolan y se suben con el permiso dtc', async () => {
    clean();
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
        return ok({ event: { id: 'srv' }, anomaly: { id: 'srv' } });
    };
    link({ dtc: true, recordings: false });
    const sync = startShopSync({});
    sync.dtcSaved(dtcLog());
    sync.anomalySaved({
        id: 'anom-1', profileId: 'veh-1', rule: 'coolant', severity: 'critical',
        message: 'Temperatura alta', value: 108, createdAt: Date.parse('2026-03-01T10:05:00Z'),
    });
    assert.equal(sync.pending().length, 2);

    const { sent } = await sync.flush();
    sync.stop();
    assert.equal(sent, 2);
    assert.equal(sync.pending().length, 0);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'http://shop.test/api/obd2-garage/dtc-events/create/prd');
    assert.equal(calls[0].body.readAt, '2026-03-01T10:00:00.000Z');
    assert.equal(calls[0].body.milStatus, 'on');
    assert.deepEqual(calls[0].body.codes, [{ code: 'P0300', status: 'present' }]);
    assert.equal(calls[1].url, 'http://shop.test/api/obd2-garage/anomalies/create/prd');
    assert.equal(calls[1].body.kind, 'coolant');
    assert.equal(calls[1].body.severity, 'critical');
    assert.deepEqual(calls[1].body.payload, { message: 'Temperatura alta', value: 108 });
});

test('sin permiso el dato se conserva (no se pierde ni se envía)', async () => {
    clean();
    let fetched = 0;
    globalThis.fetch = async () => { fetched += 1; return ok({}); };
    link({ dtc: false, recordings: false });
    const sync = startShopSync({});
    sync.dtcSaved(dtcLog());
    await sync.flush();
    sync.stop();
    assert.equal(fetched, 0);
    assert.equal(sync.pending().length, 1);
});

test('solo sube datos del vehículo emparejado', async () => {
    clean();
    const urls = [];
    globalThis.fetch = async (url) => { urls.push(url); return ok({}); };
    link({ dtc: true });
    const sync = startShopSync({});
    sync.dtcSaved(dtcLog({ id: 'dtc-other', profileId: 'veh-2' }));
    sync.dtcSaved(dtcLog({ id: 'dtc-mine' }));
    const { sent } = await sync.flush();
    sync.stop();
    assert.equal(sent, 1);
    assert.equal(urls.length, 1);
    assert.equal(sync.pending().length, 1);
    assert.equal(sync.pending()[0].payload.vehicleId, 'veh-2');
});

test('grabaciones: crea la cabecera una vez y no reenvía bloques ya subidos', async () => {
    clean();
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({ url, body });
        if (url.endsWith('/recordings/create/prd')) return ok({ recording: { id: 'rec-1' } });
        return ok({ chunk: { seq: body.seq }, inserted: true, chunkCount: body.seq + 1 });
    };
    link({ recordings: true, dtc: false });
    const records = [
        { k: 's', t: Date.parse('2026-03-02T08:00:00Z'), f: [1, 2] },
        { k: 's', t: Date.parse('2026-03-02T08:00:01Z'), f: [2, 3] },
        { k: 's', t: Date.parse('2026-03-02T08:00:02Z'), f: [3, 4] },
    ];
    const sync = startShopSync({ getRecording: async () => records });
    const finished = {
        id: 'trip-1', profileId: 'veh-1', startedAt: Date.parse('2026-03-02T08:00:00Z'),
        endedAt: Date.parse('2026-03-02T08:00:03Z'), rate: '1s',
    };
    sync.recordingSaved(finished);
    await sync.flush();
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.sampleRateMs, 1000);
    assert.equal(calls[0].body.startedAt, '2026-03-02T08:00:00.000Z');
    assert.equal(calls[1].url, 'http://shop.test/api/obd2-garage/recordings/chunks/prd');
    assert.equal(calls[1].body.id, 'rec-1');
    assert.equal(calls[1].body.seq, 0);
    assert.equal(calls[1].body.sampleCount, 3);
    assert.equal(calls[1].body.data.split('\n').length, 3);
    assert.equal(sync.pending().length, 0);

    // Un reintento con el mismo trip no duplica ni cabecera ni bloques.
    sync.recordingSaved(finished);
    await sync.flush();
    sync.stop();
    assert.equal(calls.length, 2);
    assert.equal(sync.pending().length, 0);
});

test('sin red la operación queda pendiente y se reintenta después', async () => {
    clean();
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    link({ dtc: true });
    const sync = startShopSync({});
    sync.dtcSaved(dtcLog());
    await sync.flush();
    sync.stop();
    assert.equal(sync.pending().length, 1);
    assert.equal(sync.pending()[0].attempts, 1);
    assert.ok(sync.pending()[0].lastError);
});

test('el historial local no se encola sin vehículo', () => {
    clean();
    const sync = startShopSync({});
    assert.equal(sync.dtcSaved({ id: 'x', dtcs: [] }), null);
    assert.equal(sync.anomalySaved({ id: 'a' }), null);
    assert.equal(sync.recordingSaved({ id: 'r' }), null);
    assert.equal(sync.pending().length, 0);
    sync.stop();
});

test('clearVehicle descarta solo la cola de ese vehículo', () => {
    clean();
    const sync = startShopSync({});
    sync.dtcSaved(dtcLog({ id: 'a', profileId: 'veh-1' }));
    sync.dtcSaved(dtcLog({ id: 'b', profileId: 'veh-2' }));
    sync.clearVehicle('veh-1');
    assert.equal(sync.pending().length, 1);
    assert.equal(sync.pending()[0].payload.vehicleId, 'veh-2');
    sync.stop();
});

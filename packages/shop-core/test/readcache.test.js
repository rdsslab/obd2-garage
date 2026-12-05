import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createReadCache, memoryCacheAdapter, READ_ENTITIES,
} from '../src/readcache.js';

const VEHICLE_ID = '0192f0a1-7b2a-7c3d-8e4f-5a6b7c8d9e01';
const FUEL_ID = '0192f0a1-7b2a-7c3d-8e4f-5a6b7c8d9e02';
const FUEL_ID2 = '0192f0a1-7b2a-7c3d-8e4f-5a6b7c8d9e03';

test('apply: upsert guarda el payload y delete elimina (tombstone)', async () => {
    const cache = createReadCache({ adapter: memoryCacheAdapter() });

    const created = await cache.apply({
        seq: 1, entity: 'vehicle', op: 'upsert', id: VEHICLE_ID,
        data: { id: VEHICLE_ID, plate: 'ABC-123', rev: 1 },
    });
    assert.deepEqual(created, { entity: 'vehicle', applied: true });
    assert.equal((await cache.get('vehicle', VEHICLE_ID)).plate, 'ABC-123');

    // Reaplicar con rev mayor sobrescribe (orden de seq = estado final).
    await cache.apply({ seq: 2, entity: 'vehicle', op: 'upsert', id: VEHICLE_ID, data: { id: VEHICLE_ID, plate: 'ABC-9', rev: 2 } });
    assert.equal((await cache.get('vehicle', VEHICLE_ID)).rev, 2);

    const removed = await cache.apply({ seq: 3, entity: 'vehicle', op: 'delete', id: VEHICLE_ID, data: {} });
    assert.deepEqual(removed, { entity: 'vehicle', applied: true });
    assert.equal(await cache.get('vehicle', VEHICLE_ID), null);
});

test('apply: ignora entidades desconocidas y cambios malformados', async () => {
    const cache = createReadCache({ adapter: memoryCacheAdapter() });
    assert.deepEqual(await cache.apply({ entity: 'nave_espacial', op: 'upsert', id: 'x', data: {} }), { entity: 'nave_espacial', applied: false });
    assert.deepEqual(await cache.apply({ entity: 'vehicle', op: 'upsert', id: '', data: {} }), { entity: 'vehicle', applied: false });
    assert.deepEqual(await cache.apply({ entity: 'vehicle', op: 'patch', id: VEHICLE_ID, data: {} }), { entity: 'vehicle', applied: false });
    assert.deepEqual(await cache.apply({ entity: 'vehicle', op: 'upsert', id: VEHICLE_ID, data: null }), { entity: 'vehicle', applied: false });
});

test('list: filtra por objeto o predicado, ordena y limita como el servidor', async () => {
    const cache = createReadCache({ adapter: memoryCacheAdapter() });
    await cache.apply({ entity: 'fuel_entry', op: 'upsert', id: FUEL_ID, data: { id: FUEL_ID, vehicleId: 'v1', filledAt: '2026-12-01T10:00:00Z', totalCents: 100 } });
    await cache.apply({ entity: 'fuel_entry', op: 'upsert', id: FUEL_ID2, data: { id: FUEL_ID2, vehicleId: 'v1', filledAt: '2026-12-02T10:00:00Z', totalCents: 200 } });
    await cache.apply({ entity: 'fuel_entry', op: 'upsert', id: VEHICLE_ID, data: { id: VEHICLE_ID, vehicleId: 'v2', filledAt: '2026-12-03T10:00:00Z', totalCents: 300 } });

    // Desc por fecha (como ORDER BY filled_at DESC) con tope.
    const latest = await cache.list('fuel_entry', { filter: { vehicleId: 'v1' }, sortBy: 'filledAt', limit: 1 });
    assert.deepEqual(latest.map(r => r.id), [FUEL_ID2]);

    // Asc.
    const oldest = await cache.list('fuel_entry', { sortBy: 'filledAt', direction: 'asc', limit: 1 });
    assert.equal(oldest[0].id, FUEL_ID);

    // Predicado.
    const expensive = await cache.list('fuel_entry', { filter: r => r.totalCents > 150 });
    assert.equal(expensive.length, 2);

    // Sin filtro: todas.
    assert.equal((await cache.list('fuel_entry')).length, 3);
});

test('cursor y meta persisten en el adaptador', async () => {
    const cache = createReadCache({ adapter: memoryCacheAdapter() });
    assert.equal(await cache.getCursor(), 0);
    await cache.setCursor(41);
    assert.equal(await cache.getCursor(), 41);
    await cache.setMeta('syncedAt', '2026-12-05T10:00:00Z');
    assert.equal(await cache.getMeta('syncedAt'), '2026-12-05T10:00:00Z');
});

test('getComputed/putComputed y clear', async () => {
    const cache = createReadCache({ adapter: memoryCacheAdapter() });
    await cache.putComputed('catalogs.fuel', { items: [{ id: 'f1', name: 'Gasolina' }] });
    assert.deepEqual((await cache.getComputed('catalogs.fuel')).items.length, 1);
    assert.equal(await cache.getComputed('no-existe'), null);

    await cache.apply({ entity: 'vehicle', op: 'upsert', id: VEHICLE_ID, data: { id: VEHICLE_ID } });
    await cache.clear();
    assert.equal(await cache.get('vehicle', VEHICLE_ID), null);
    assert.equal(await cache.getComputed('catalogs.fuel'), null);
});

test('valida el adaptador y respeta la lista de entidades', async () => {
    assert.throws(() => createReadCache({ adapter: {} }), /put/);
    const cache = createReadCache({ adapter: memoryCacheAdapter(), entities: ['vehicle'] });
    assert.deepEqual(cache.entities, ['vehicle']);
    // fuel_entry fuera de la lista: ignorado.
    assert.deepEqual(await cache.apply({ entity: 'fuel_entry', op: 'upsert', id: FUEL_ID, data: {} }), { entity: 'fuel_entry', applied: false });
    void READ_ENTITIES;
});

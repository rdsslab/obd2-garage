/**
 * Catálogo remoto de perfiles: descarga → validación → registro, con los
 * respaldos en cascada (copia local → catálogo incluido en la app).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEcuCatalog } from '../src/ecu-catalog.js';

const makeStorage = (initial = null) => {
    const map = new Map(initial ? [['obd.ecuCatalog.v1', initial]] : []);
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: (k) => map.delete(k),
        _map: map,
    };
};

const fakeExisting = () => ({
    ECU_PROFILES: { GENERAL: { name: 'General', sessions: [], commands: ['GENERAL'] } },
    KWP_DATA_BLOCKS: {},
});

const validCatalog = (over = {}) => JSON.stringify({
    type: 'obdii-ecu-catalog',
    version: 1,
    updatedAt: '2026-12-24T00:00:00.000Z',
    blocks: {
        BLOQUE_PRUEBA: {
            id: '01', command: '2101', name: 'Datos 01', responsePrefix: 0x61,
            fields: [{ name: 'RPM', unit: 'RPM', byte: 0, type: 'le16', scale: 0.25 }],
        },
    },
    profiles: {
        PRUEBA_X: {
            name: 'ECU de prueba', vehicle: 'Marca X 2020', description: 'perfil de prueba',
            extends: 'GENERAL',
            protocol: { atsp: '5', protocolName: 'ISO 14230-4 KWP' },
            header: '81 11 F1',
            sessions: [{ cmd: '1081', name: 'Default' }],
            dataBlocks: ['BLOQUE_PRUEBA'],
            commands: ['GENERAL'],
            revision: 1,
            ...over,
        },
    },
});

const okFetch = (body) => async () => ({ ok: true, json: async () => JSON.parse(body) });
const failFetch = async () => { throw new Error('sin red'); };
const notFoundFetch = async () => ({ ok: false, status: 404 });

test('catálogo remoto válido: registra el perfil y guarda la copia', async () => {
    const existing = fakeExisting();
    const storage = makeStorage();
    const r = await loadEcuCatalog({
        url: 'ecu-catalog.json', fetchImpl: okFetch(validCatalog()), storage, existing,
    });
    assert.equal(r.source, 'remote');
    assert.deepEqual(r.added, ['PRUEBA_X']);
    assert.equal(existing.ECU_PROFILES.PRUEBA_X.header, '81 11 F1');
    assert.equal(existing.KWP_DATA_BLOCKS.BLOQUE_PRUEBA.fields[0].decode([0xF8, 0x1A]), 1726);
    assert.ok(storage._map.has('obd.ecuCatalog.v1'), 'queda copia para ir sin red');
});

test('sin red pero con copia guardada: usa la caché', async () => {
    const existing = fakeExisting();
    const cached = JSON.stringify({ at: Date.now(), doc: JSON.parse(validCatalog()) });
    const storage = makeStorage(cached);
    const r = await loadEcuCatalog({ url: 'x.json', fetchImpl: failFetch, storage, existing });
    assert.equal(r.source, 'cache');
    assert.deepEqual(r.added, ['PRUEBA_X']);
});

test('sin red y sin copia: se queda con el catálogo de la app', async () => {
    const existing = fakeExisting();
    const r = await loadEcuCatalog({ url: 'x.json', fetchImpl: failFetch, storage: makeStorage(), existing });
    assert.equal(r.source, 'bundled');
    assert.deepEqual(r.added, []);
    assert.equal(existing.ECU_PROFILES.PRUEBA_X, undefined);
});

test('404 o JSON inválido: degrada, no rompe', async () => {
    const existing = fakeExisting();
    const a = await loadEcuCatalog({ url: 'x.json', fetchImpl: notFoundFetch, storage: makeStorage(), existing });
    assert.equal(a.source, 'bundled');

    const b = await loadEcuCatalog({
        url: 'x.json', fetchImpl: okFetch('{"type": "otro", "version": 9}'),
        storage: makeStorage(), existing,
    });
    assert.equal(b.source, 'bundled');
    assert.equal(existing.ECU_PROFILES.PRUEBA_X, undefined);
});

test('copia caducada: no se usa', async () => {
    const existing = fakeExisting();
    const stale = JSON.stringify({ at: Date.now() - 30 * 24 * 3600 * 1000, doc: JSON.parse(validCatalog()) });
    const r = await loadEcuCatalog({ url: 'x.json', fetchImpl: failFetch, storage: makeStorage(stale), existing });
    assert.equal(r.source, 'bundled');
});

test('una revisión menor no pisa la instalada', async () => {
    const existing = fakeExisting();
    existing.ECU_PROFILES.PRUEBA_X = { name: 'Instalada', revision: 5, sessions: [], commands: ['GENERAL'] };
    const r = await loadEcuCatalog({
        url: 'x.json', fetchImpl: okFetch(validCatalog({ revision: 2 })),
        storage: makeStorage(), existing,
    });
    assert.equal(r.source, 'remote');
    assert.deepEqual(r.updated, []);
    assert.deepEqual(r.skipped, ['PRUEBA_X']);
    assert.equal(existing.ECU_PROFILES.PRUEBA_X.name, 'Instalada');
});

/**
 * Bucle completo del laboratorio, con la ECU simulada:
 *
 *   captura real (SimTransport) → bundle → fixture → replay → borrador de
 *   perfil → catálogo validable → registro
 *
 * Es la prueba de que lo que envía un usuario con un vehículo no soportado
 * sirve de verdad para crear su perfil sin tener el auto delante.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ELM327, Diagnostics, FrameRecorder, buildCaptureBundle,
    getProfile, parseCatalog, registerCatalog, ECU_PROFILES, KWP_DATA_BLOCKS,
} from '@obdii/core';
import { SimTransport } from '@obdii/core/sim-transport.js';
import { summarize, buildFixture, replay, draft, inferConnection, blockDumps } from './lab.js';

const silentLogger = { debug() {}, info() {}, warn() {} };

/** Graba una sesión real contra el simulador y devuelve el bundle. */
async function capture() {
    const sim = new SimTransport();
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    const rec = new FrameRecorder().start();
    elm.onFrame = (f) => rec.record(f);
    await elm.connect(sim);
    await elm.initialize(getProfile('SIM2K_33'));
    const diag = new Diagnostics(elm);
    const dtcs = await diag.readDtcs();
    const prep = await diag.prepareLive();
    const live = prep ? await diag.sampleLive() : null;
    const ecuInfo = await diag.readEcuInfo();
    rec.mark('ralentí');
    await elm.sendRaw('2101');
    rec.stop();
    const bundle = buildCaptureBundle({
        recorder: rec, elm,
        profile: { key: 'SIM2K_33', name: 'Siemens VDO SIM2K-33' },
        dtcs, ecuInfo,
        vehicle: { brand: 'SAIC', model: 'Wuling', year: '2008', country: 'CN', engine: '1.2', notes: 'prueba' },
    });
    await elm.disconnect();
    return { bundle, live };
}

test('summarize: describe lo que trajo la captura', async () => {
    const { bundle } = await capture();
    const s = summarize(bundle);
    assert.ok(s.frames > 10);
    assert.equal(s.truncated, false);
    assert.ok(s.answered.includes('2101'), 'el bloque de datos se leyó');
    assert.ok(s.answered.includes('1800FF00'), 'el servicio 18 respondió');
    assert.deepEqual(s.markers, ['ralentí']);
    // El VIN y el serie viajan anonimizados: no deben aparecer como respondidos
    // con datos, y el fixture no puede reproducirlos.
    assert.equal(s.redaction.identifiers, false);
});

test('buildFixture: reproduce los comandos ok y salta AT y anonimizados', async () => {
    const { bundle } = await capture();
    const fx = buildFixture(bundle);
    assert.ok(fx.responses['2101'], 'el bloque 2101 está');
    assert.ok(fx.responses['1800FF00'], 'el servicio 18 está');
    assert.ok(!Object.keys(fx.responses).some(c => /^AT/i.test(c)), 'los AT no se reproducen');
    assert.ok(!('1A90' in fx.responses), 'el VIN anonimizado no se reproduce');
    assert.ok(!('1A8C' in fx.responses), 'el número de serie anonimizado no se reproduce');
    // La respuesta del fixture es el dato limpio, no el fotograma con cabeceras
    assert.match(fx.responses['2101'], /^61 01/);
});

test('buildFixture por estado: --marker deja solo ese estado', async () => {
    const { bundle } = await capture();
    const fx = buildFixture(bundle, { marker: 'ralentí' });
    assert.ok(fx.responses['2101']);
    const none = buildFixture(bundle, { marker: 'acelerón' });
    assert.equal(none.used, 0, 'sin fotogramas de ese estado');
});

test('replay: la ECU capturada responde sin el vehículo', async () => {
    const { bundle, live } = await capture();
    const fx = buildFixture(bundle);
    const r = await replay(fx, { profileKey: 'SIM2K_33' });
    assert.equal(r.mode, 'kwp2000');
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.dtcs.dtcs.map(d => d.code), ['P1535', 'P0501', 'P0335']);
    assert.equal(r.live.fields.find(f => f.name === 'Engine RPM').value, 897);
    assert.equal(r.live.fields.find(f => f.name === 'Engine RPM').value,
        live.fields.find(f => f.name === 'Engine RPM').value, 'coincide con la captura original');
});

test('inferConnection: saca protocolo, cabecera, sesiones y bloques', async () => {
    const { bundle } = await capture();
    const conn = inferConnection(bundle);
    assert.equal(conn.atsp, '5');
    assert.equal(conn.header, '81 11 F1');
    assert.ok(conn.sessions.some(s => s.cmd === '1081'));
    assert.ok(conn.blocks.some(b => b.id === '01'));
});

test('blockDumps: vuelca los bytes por estado para calibrar', async () => {
    const { bundle } = await capture();
    const dumps = blockDumps(bundle);
    assert.ok(dumps['01'], 'hay volcado del bloque 01');
    const estados = Object.keys(dumps['01']);
    assert.ok(estados.includes('ralentí'));
    // Sin el prefijo "61 01": solo los datos
    const hex = dumps['01']['ralentí'] ?? dumps['01']['(sin estado)'];
    assert.ok(!hex.startsWith('61 01'), hex);
});

test('draft: propone perfil y catálogo validable, con bloques namespaces', async () => {
    const { bundle } = await capture();
    const d = draft(bundle);
    assert.equal(d.key, 'ECU_SAIC_WULING');
    assert.equal(d.profile.extends, 'GENERAL');
    assert.equal(d.profile.protocol.atsp, '5');
    assert.equal(d.profile.header, '81 11 F1');
    assert.deepEqual(d.profile.commands, ['GENERAL']);
    // Las claves de bloque llevan el nombre del perfil: no pisan las de la app
    const blockKeys = Object.keys(d.catalog.blocks);
    assert.ok(blockKeys.length > 0);
    assert.ok(blockKeys.every(k => k.startsWith('ECU_SAIC_WULING_')), blockKeys.join(','));
    assert.deepEqual(d.profile.dataBlocks, blockKeys);
    // Los campos quedan vacíos: la calibración es manual
    assert.ok(blockKeys.every(k => d.catalog.blocks[k].fields.length === 0));

    const parsed = parseCatalog(d.catalog);
    assert.equal(parsed.ok, true, parsed.error);
});

test('draft + registerCatalog: el perfil queda usable sin recompilar la app', async () => {
    const { bundle } = await capture();
    const d = draft(bundle);
    const parsed = parseCatalog(d.catalog);
    assert.equal(parsed.ok, true, parsed.error);

    // Se registra sobre copias para no contaminar los catálogos de la app
    const existing = {
        ECU_PROFILES: { GENERAL: { ...ECU_PROFILES.GENERAL } },
        KWP_DATA_BLOCKS: { ...KWP_DATA_BLOCKS },
    };
    const r = registerCatalog({ blocks: parsed.blocks, profiles: parsed.profiles, existing });
    assert.deepEqual(r.added, ['ECU_SAIC_WULING']);
    assert.deepEqual(r.skipped, []);

    const p = existing.ECU_PROFILES.ECU_SAIC_WULING;
    assert.equal(p.name, 'ECU SAIC Wuling');
    assert.equal(p.header, '81 11 F1');
    assert.ok(p.dataBlocks.length > 0);
    // La app conserva los suyos intactos
    assert.equal(ECU_PROFILES.ECU_SAIC_WULING, undefined);
    assert.equal(KWP_DATA_BLOCKS.BLOCK_01.fields.length > 0, true);
});

test('draft: un perfil que extiende de uno inexistente se rechaza', async () => {
    const { bundle } = await capture();
    const d = draft(bundle);
    d.catalog.profiles.ECU_SAIC_WULING.extends = 'NO_EXISTE';
    const parsed = parseCatalog(d.catalog);
    assert.equal(parsed.ok, true, 'parse no conoce los perfiles de la app');
    const existing = { ECU_PROFILES: {}, KWP_DATA_BLOCKS: {} };
    const r = registerCatalog({ blocks: parsed.blocks, profiles: parsed.profiles, existing });
    assert.deepEqual(r.added, []);
    assert.deepEqual(r.skipped, ['ECU_SAIC_WULING']);
    assert.equal(existing.ECU_PROFILES.ECU_SAIC_WULING, undefined);
});

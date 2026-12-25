/**
 * Catálogo de perfiles publicable: validación estricta, compilación de campos
 * declarativos y fusión con revisiones (el perfil de la app gana salvo mejora).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCatalog, registerCatalog, ECU_PROFILES, KWP_DATA_BLOCKS, getProfile } from '../src/index.js';

const goodProfile = (over = {}) => ({
    name: 'ECU de prueba',
    vehicle: 'Marca X 2020',
    description: 'Perfil de prueba',
    protocol: { atsp: '5', protocolName: 'ISO 14230-4 KWP' },
    header: '81 11 F1',
    sessions: [{ cmd: '1081', name: 'Default' }],
    testerPresentInterval: 2000,
    dataBlocks: ['BLOCK_01'],
    commands: ['GENERAL'],
    timing: { initTimeout: 8000, commandTimeout: 4000 },
    revision: 1,
    ...over,
});

const goodBlock = (over = {}) => ({
    id: '01',
    command: '2101',
    name: 'Datos 01',
    responsePrefix: 0x61,
    length: 4,
    fields: [
        { name: 'RPM', unit: 'RPM', byte: 0, type: 'le16', scale: 0.25, confirmed: true },
        { name: 'Volt', unit: 'V', byte: 2, type: 'u8', scale: 0.1, round: 1 },
    ],
    ...over,
});

const catalog = (profiles, blocks) => ({
    type: 'obdii-ecu-catalog',
    version: 1,
    updatedAt: '2026-12-24T00:00:00.000Z',
    blocks: blocks ?? { BLOCK_01: goodBlock() },
    profiles: profiles ?? { PRUEBA_X: goodProfile() },
});

test('parseCatalog: acepta un catálogo válido y compila los campos', () => {
    const r = parseCatalog(catalog());
    assert.equal(r.ok, true, r.error);
    const block = r.blocks.BLOCK_01;
    assert.equal(block.id, '01');
    assert.equal(block.length, 4);
    // le16 (poco significativo primero): F8 1A → 0x1AF8 = 6904; × 0.25 = 1726
    assert.equal(block.fields[0].decode([0xF8, 0x1A, 0x5A, 0x00]), 1726);
    // u8 × 0.1 con round 1 → 59 * 0.1 = 5.9
    assert.equal(block.fields[1].decode([0x00, 0x00, 0x3B, 0x00]), 5.9);
    assert.equal(r.profiles.PRUEBA_X.header, '81 11 F1');
});

test('parseCatalog: rechaza documentos mal formados', () => {
    assert.equal(parseCatalog(null).ok, false);
    assert.equal(parseCatalog({ type: 'x', version: 1, blocks: {}, profiles: {} }).ok, false);
    assert.equal(parseCatalog({ type: 'obdii-ecu-catalog', version: 2, blocks: {}, profiles: {} }).ok, false);
    assert.equal(parseCatalog({ type: 'obdii-ecu-catalog', version: 1, blocks: {}, profiles: {} }).ok, false, 'sin perfiles');
    // campo sin byte → bloque inválido
    const bad = catalog({ PRUEBA_X: goodProfile() }, { BLOCK_01: goodBlock({ fields: [{ name: 'x', type: 'le16' }] }) });
    assert.equal(parseCatalog(bad).ok, false);
    // perfil sin nombre → inválido
    assert.equal(parseCatalog(catalog({ PRUEBA_X: goodProfile({ name: '' }) })).ok, false);
    // atsp no válido
    assert.equal(parseCatalog(catalog({ PRUEBA_X: goodProfile({ protocol: { atsp: 'zz', protocolName: 'x' } }) })).ok, false);
});

test('parseCatalog: los bloques que referencia el perfil deben existir', () => {
    const r = parseCatalog(catalog({ PRUEBA_X: goodProfile({ dataBlocks: ['BLOCK_01', 'NOPE'] }) }));
    assert.equal(r.ok, true);
    assert.deepEqual(r.profiles.PRUEBA_X.dataBlocks, ['BLOCK_01'], 'descarta bloques desconocidos');
});

test('registerCatalog: añade perfiles nuevos y no pisa los de la app', () => {
    const existing = { ECU_PROFILES: { GENERAL: { ...ECU_PROFILES.GENERAL } }, KWP_DATA_BLOCKS: {} };
    const parsed = parseCatalog(catalog());
    const r = registerCatalog({ blocks: parsed.blocks, profiles: parsed.profiles, existing });
    assert.deepEqual(r.added, ['PRUEBA_X']);
    assert.equal(existing.ECU_PROFILES.PRUEBA_X.name, 'ECU de prueba');
    assert.ok(existing.KWP_DATA_BLOCKS.BLOCK_01);
    // La app conserva el suyo
    assert.equal(existing.ECU_PROFILES.SIM2K_33, undefined);
});

test('registerCatalog: solo mejora con una revisión mayor', () => {
    const existing = { ECU_PROFILES: { PRUEBA_X: goodProfile({ revision: 3 }) }, KWP_DATA_BLOCKS: {} };
    const parsed = parseCatalog(catalog({ PRUEBA_X: goodProfile({ revision: 2 }) }));
    const r = registerCatalog({ blocks: parsed.blocks, profiles: parsed.profiles, existing, onSkip: () => {} });
    assert.deepEqual(r.updated, []);
    assert.deepEqual(r.skipped, ['PRUEBA_X']);
    assert.equal(existing.ECU_PROFILES.PRUEBA_X.revision, 3, 'se queda la versión mayor');

    const better = parseCatalog(catalog({ PRUEBA_X: goodProfile({ revision: 4, name: 'Mejorada' }) }));
    const r2 = registerCatalog({ blocks: better.blocks, profiles: better.profiles, existing });
    assert.deepEqual(r2.updated, ['PRUEBA_X']);
    assert.equal(existing.ECU_PROFILES.PRUEBA_X.name, 'Mejorada');
});

test('registerCatalog: un bloque ya incluido en la app no se sustituye', () => {
    const existing = { ECU_PROFILES: {}, KWP_DATA_BLOCKS: { BLOCK_01: { id: '01', command: '2101', fields: [] } } };
    const parsed = parseCatalog(catalog({ PRUEBA_X: goodProfile() }, { BLOCK_01: goodBlock() }));
    const skipped = [];
    registerCatalog({ blocks: parsed.blocks, profiles: parsed.profiles, existing, onSkip: (m) => skipped.push(m) });
    assert.equal(existing.KWP_DATA_BLOCKS.BLOCK_01.fields.length, 0, 'el bloque de la app intacto');
    assert.ok(skipped.some(s => /BLOCK_01/.test(s)));
});

test('un perfil remoto compilado decodifica como los de la app', async () => {
    // Bucle completo: catálogo → registro → getProfile → bloques decodificables
    const parsed = parseCatalog(catalog({ PRUEBA_X: goodProfile({ extends: 'GENERAL' }) }));
    const existing = { ECU_PROFILES: { GENERAL: { ...ECU_PROFILES.GENERAL } }, KWP_DATA_BLOCKS: {} };
    registerCatalog({ blocks: parsed.blocks, profiles: parsed.profiles, existing });
    const p = existing.ECU_PROFILES.PRUEBA_X;
    assert.equal(p.extends, 'GENERAL');
    assert.deepEqual(p.commands, ['GENERAL']);
    const block = existing.KWP_DATA_BLOCKS.BLOCK_01;
    assert.equal(block.fields[0].decode([0xF8, 0x1A, 0, 0]), 1726);
    // getProfile de la app sigue intacto (no se contaminó el módulo)
    assert.equal(getProfile('SIM2K_33').name, 'Siemens VDO SIM2K-33');
});

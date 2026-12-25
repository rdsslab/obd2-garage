/**
 * Perfil GENERAL + herencia de perfiles + catálogos de comandos.
 *
 * El perfil GENERAL es el que usa un vehículo de otra marca todavía sin
 * calibrar: detección automática y solo comandos estándar. Los perfiles
 * específicos (SIM2K-33) heredan de él y sobrescriben lo suyo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ELM327, Diagnostics, getProfile, listProfiles,
    isKwpProfile, profileDataBlocks,
    resolveCommands, commandsFor, GENERAL_COMMANDS, KWP_DATA_BLOCKS,
} from '../src/index.js';
import { SimTransport } from '../src/sim-transport.js';

const silentLogger = { debug() {}, info() {}, warn() {} };

test('listProfiles: GENERAL primero y con los campos que muestra la UI', () => {
    const profiles = listProfiles();
    assert.equal(profiles[0].key, 'GENERAL');
    assert.ok(profiles.every(p => p.key && p.name && p.vehicle && p.description));
    assert.ok(profiles.some(p => p.key === 'SIM2K_33'));
});

test('GENERAL: detección automática, sin sesión KWP ni bloques calibrados', () => {
    const p = getProfile('GENERAL');
    assert.equal(p.protocol.atsp, '0');
    assert.equal(p.header, null);
    assert.deepEqual(p.sessions, []);
    assert.equal(isKwpProfile(p), false);
    assert.deepEqual(profileDataBlocks(p), []);
    assert.deepEqual(p.commands, ['GENERAL']);
    // Heredado del propio GENERAL (no hay más arriba)
    assert.equal(p.timing.commandTimeout, 4000);
});

test('SIM2K-33 hereda de GENERAL y sobrescribe solo lo suyo', () => {
    const p = getProfile('SIM2K_33');
    // Propios
    assert.equal(p.protocol.atsp, '5');
    assert.equal(p.header, '81 11 F1');
    assert.equal(p.sessions.length, 2);
    assert.equal(p.testerPresentInterval, 2000);
    assert.deepEqual(p.dataBlocks, ['BLOCK_01', 'BLOCK_02']);
    assert.equal(isKwpProfile(p), true);
    // Heredados de GENERAL (merge profundo de protocol/timing)
    assert.equal(p.protocol.protocolName, 'ISO 14230-4 KWP (fast init, 10.4 kbaud)');
    assert.equal(p.timing.initTimeout, 8000);
    assert.deepEqual(p.commands, ['GENERAL', 'KWP_SIM2K33']);
    // La herencia no muta el catálogo
    assert.equal(getProfile('GENERAL').protocol.atsp, '0');
    assert.equal('extends' in p, false);
});

test('getProfile: clave desconocida → null', () => {
    assert.equal(getProfile('NO_EXISTE'), null);
    assert.equal(getProfile(null), null);
    assert.equal(getProfile(undefined), null);
});

test('resolveCommands: deduplica por comando y el último catálogo gana', () => {
    const general = resolveCommands('GENERAL');
    assert.equal(general.length, GENERAL_COMMANDS.length);
    assert.ok(general.every(c => c.command && c.parse));

    const sim = resolveCommands(['GENERAL', 'KWP_SIM2K33']);
    const byCmd = new Map(sim.map(c => [c.command, c]));
    assert.equal(byCmd.get('1800FF00').verified, true, 'SIM2K confirma el servicio 18');
    assert.equal(byCmd.get('18FFFF00').protocol, 'kwp2000');
    // Un comando no se repite
    assert.equal(new Set(sim.map(c => c.command)).size, sim.length);
});

test('commandsFor filtra por grupo y protocolo (any cuenta como cualquiera)', () => {
    const live = commandsFor('GENERAL', { group: 'live', protocol: 'obd2' });
    assert.ok(live.every(c => c.group === 'live'));
    assert.ok(live.every(c => c.protocol === 'obd2' || c.protocol === 'any'));
    assert.ok(live.some(c => c.command === '010C'), 'RPM está en el catálogo');
    // ATRV lo responde el adaptador, en cualquier protocolo
    assert.ok(live.some(c => c.command === 'ATRV'));
    // Los comandos que escriben en la ECU nunca salen en un barrido
    assert.ok(!live.some(c => c.command === '04' || c.command === '14FF00'));
    const clear = commandsFor('GENERAL', { group: 'clear' });
    assert.deepEqual(clear.map(c => c.command).sort(), ['04', '14FF00']);
});

test('profileDataBlocks: solo bloques declarados y existentes', () => {
    assert.deepEqual(profileDataBlocks(getProfile('SIM2K_33')).map(b => b.id), ['01', '02']);
    assert.deepEqual(profileDataBlocks(getProfile('GENERAL')), []);
    assert.deepEqual(profileDataBlocks(null), []);
    assert.equal(KWP_DATA_BLOCKS.BLOCK_01.length, 78);
});

test('initialize(GENERAL): auto-detecta sin enviar "AT SH null"', async () => {
    const sim = new SimTransport();
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    await elm.connect(sim);
    const info = await elm.initialize(getProfile('GENERAL'));
    // El simulador responde NRC a 0100, así que el auto-detect acaba en KWP2000
    assert.equal(elm.mode, 'kwp2000', JSON.stringify(info));
    assert.ok(sim.log.includes('ATSP0'), 'ATSP0 antes del auto-detect');
    assert.ok(!sim.log.some(c => /AT ?SH null/i.test(c)), 'ningún header nulo por el perfil genérico');
    assert.ok(sim.log.some(c => /^AT ?WM/i.test(c)), 'el escaneo KWP sí configura keep-alive');
    await elm.disconnect();
});

test('Diagnostics con GENERAL: DTCs sí, datos en vivo no (sin bloques calibrados)', async () => {
    const sim = new SimTransport();
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    await elm.connect(sim);
    await elm.initialize(getProfile('GENERAL'));
    const diag = new Diagnostics(elm);

    const { dtcs, source } = await diag.readDtcs();
    assert.deepEqual(dtcs.map(d => d.code), ['P1535', 'P0501', 'P0335']);
    assert.match(source, /servicio 18/);

    // Sin bloque calibrado no se decodifica nada: mejor "sin datos" que inventar
    assert.equal(await diag.prepareLive(), null);
    assert.equal(await diag.sampleLive(), null);
    assert.equal(await diag.readEngineRpm(), null);

    // Y por eso el borrado se niega (no puede comprobar que el motor esté parado)
    const r = await diag.clearDtcs();
    assert.equal(r.ok, false);
    assert.match(r.error, /No se pudo comprobar/);
    assert.ok(!sim.log.includes('14FF00'), 'no se escribe en la ECU sin confirmar RPM');
    await elm.disconnect();
});

test('Diagnostics con SIM2K-33: los bloques calibrados siguen decodificando', async () => {
    const sim = new SimTransport();
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    await elm.connect(sim);
    await elm.initialize(getProfile('SIM2K_33'));
    const diag = new Diagnostics(elm);

    const prep = await diag.prepareLive();
    assert.match(prep.source, /2101/);
    const snap = await diag.sampleLive();
    assert.equal(snap.fields.find(f => f.name === 'Engine RPM').value, 897);
    assert.equal(await diag.readEngineRpm(), 897);
    await elm.disconnect();
});

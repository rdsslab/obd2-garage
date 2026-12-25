/**
 * Captura de diagnóstico: grabador, anonimización, bundle y descubrimiento.
 *
 * El caso de uso es «el usuario conecta un vehículo de otra marca y no
 * funciona»: todo lo que se graba (incluidos los fracasos) viaja en un JSON
 * que el usuario envía al desarrollador. Nada se sube a ningún servidor.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ELM327, FrameRecorder, classifyFrame, isSensitiveCommand,
    buildCaptureBundle, captureFileName, runDiscovery,
    nextCaptureLineage, createLineageStore, vehicleKey, newLineageId,
} from '../src/index.js';
import { SimTransport } from '../src/sim-transport.js';

const silentLogger = { debug() {}, info() {}, warn() {} };

test('classifyFrame: estados de una respuesta', () => {
    assert.equal(classifyFrame({ rx: '41 0C 1A F8' }), 'ok');
    assert.equal(classifyFrame({ rx: '7F 01 11' }), 'nrc');
    assert.equal(classifyFrame({ rx: '7F 21 12\n' }), 'nrc');
    assert.equal(classifyFrame({ rx: '' }), 'empty');
    assert.equal(classifyFrame({ rx: 'NO DATA' }), 'error');
    assert.equal(classifyFrame({ rx: 'BUS INIT: ERROR' }), 'error');
    assert.equal(classifyFrame({ rx: 'x', timeout: true }), 'timeout');
    assert.equal(classifyFrame({ rx: 'x', error: 'boom' }), 'error');
    // Un 7F dentro de datos no es una respuesta negativa
    assert.equal(classifyFrame({ rx: '61 01 7F 00 12 34' }), 'ok');
});

test('isSensitiveCommand: solo VIN y número de serie', () => {
    assert.equal(isSensitiveCommand('0902'), true);
    assert.equal(isSensitiveCommand('1A90'), true);
    assert.equal(isSensitiveCommand('1A8C'), true);
    assert.equal(isSensitiveCommand('1A87'), true);
    // Los números de pieza y versiones NO son personales: se mantienen
    assert.equal(isSensitiveCommand('1A86'), false);
    assert.equal(isSensitiveCommand('1A91'), false);
    assert.equal(isSensitiveCommand('010C'), false);
    assert.equal(isSensitiveCommand(null), false);
});

test('FrameRecorder: graba, marca estados y resume', () => {
    const r = new FrameRecorder({ maxFrames: 10, maxMs: 60_000 });
    assert.equal(r.active, false);
    r.start();
    assert.equal(r.active, true);
    r.mark('ralentí');
    assert.equal(r.record({ cmd: '010C', rx: '41 0C 1A F8', ms: 12 }), true);
    r.mark('acelerón');
    assert.equal(r.record({ cmd: '010C', rx: '7F 01 11', ms: 9 }), true);
    assert.equal(r.record({ cmd: '2101', rx: '', timeout: true }), true);
    r.stop();
    assert.equal(r.active, false);
    assert.equal(r.record({ cmd: 'ATZ', rx: 'OK' }), false, 'tras stop no graba');

    assert.deepEqual(r.frames.map(f => f.marker), ['ralentí', 'acelerón', 'acelerón']);
    const s = r.summary();
    assert.equal(s.frames, 3);
    assert.equal(s.byStatus.ok, 1);
    assert.equal(s.byStatus.nrc, 1);
    assert.equal(s.byStatus.timeout, 1);
    assert.deepEqual(s.markers, ['ralentí', 'acelerón']);
    const rpm = s.byCommand.find(c => c.cmd === '010C');
    assert.equal(rpm.sent, 2);
    assert.equal(rpm.ok, 1);
    assert.equal(rpm.nrc, 1);
});

test('FrameRecorder: se detiene solo al alcanzar los límites', () => {
    const r = new FrameRecorder({ maxFrames: 3, maxMs: 60_000 }).start();
    for (let i = 0; i < 10; i++) r.record({ cmd: '010C', rx: '41 0C' });
    assert.equal(r.frames.length, 3);
    assert.equal(r.truncated, true);
    assert.equal(r.active, false);
    assert.equal(r.summary().truncated, true);

    const slow = new FrameRecorder({ maxFrames: 1000, maxMs: 30 }).start();
    const t0 = Date.now();
    while (slow.active && Date.now() - t0 < 2000) slow.record({ cmd: 'ATZ', rx: 'OK' });
    assert.equal(slow.truncated, true, 'el límite de tiempo también corta');
});

test('buildCaptureBundle: anonimiza VIN y serie salvo autorización', () => {
    const r = new FrameRecorder().start();
    r.record({ cmd: '0902', rx: '49 02 01 4B 4D 48' });          // VIN
    r.record({ cmd: '1A8C', rx: '5A 8C 4B 52 37 37' });          // nº de serie
    r.record({ cmd: '1A86', rx: '5A 86 35 57 59 35' });          // nº de pieza: no sensible
    r.record({ cmd: '010C', rx: '41 0C 1A F8' });
    r.stop();

    const bundle = buildCaptureBundle({
        recorder: r,
        elm: { version: 'ELM327 v1.5', protocol: 'ISO 14230-4', mode: 'kwp2000' },
        profile: { key: 'GENERAL', name: 'General' },
        vehicle: { brand: 'X', model: 'Y', year: '2020', country: 'PE', engine: '1.5', notes: '' },
        app: { version: '1.4.0', platform: 'pwa' },
        ecuInfo: { 'VIN (from ECU)': { id: '90', text: 'KMHD1', hex: '4B4D484431' }, 'Part Number': { id: '86', text: '5WY5' } },
    });

    assert.equal(bundle.type, 'obdii-capture');
    assert.equal(bundle.version, 1);
    assert.equal(bundle.redaction.identifiers, false);
    const byCmd = Object.fromEntries(bundle.frames.map(f => [f.cmd, f]));
    assert.match(byCmd['0902'].rx, /anonimizado/);
    assert.equal(byCmd['0902'].redacted, true);
    assert.match(byCmd['1A8C'].rx, /anonimizado/);
    assert.equal(byCmd['1A86'].rx, '5A 86 35 57 59 35', 'el nº de pieza se conserva');
    assert.equal(byCmd['010C'].rx, '41 0C 1A F8');
    assert.match(bundle.ecuInfo['VIN (from ECU)'].text, /anonimizado/);
    assert.equal(bundle.ecuInfo['Part Number'].text, '5WY5');
    assert.equal(bundle.device.adapter, 'ELM327 v1.5');
    assert.equal(bundle.profile.key, 'GENERAL');
    assert.equal(bundle.vehicle.country, 'PE');
    assert.equal(bundle.summary.frames, 4);

    // Con autorización explícita, se incluyen tal cual
    const full = buildCaptureBundle({ recorder: r, includeIdentifiers: true });
    assert.equal(full.redaction.identifiers, true);
    assert.equal(full.frames.find(f => f.cmd === '0902').rx, '49 02 01 4B 4D 48');
});

test('nextCaptureLineage: la primera captura abre serie; las siguientes enlazan', () => {
    const first = nextCaptureLineage(null);
    assert.match(first.id, /^lin-/);
    assert.equal(first.attempt, 1);
    assert.equal(first.supersedes, null);

    // Lo que se guarda después de cada captura: { id, attempt, captureId }
    const saved1 = { id: first.id, attempt: first.attempt, captureId: 'cap-1' };
    const second = nextCaptureLineage(saved1);
    assert.equal(second.id, first.id, 'mantiene la serie');
    assert.equal(second.attempt, 2);
    assert.equal(second.supersedes, 'cap-1');

    const saved2 = { id: second.id, attempt: second.attempt, captureId: 'cap-2' };
    const third = nextCaptureLineage(saved2);
    assert.equal(third.id, first.id);
    assert.equal(third.attempt, 3);
    assert.equal(third.supersedes, 'cap-2');

    assert.notEqual(newLineageId(), newLineageId());
});

test('vehicleKey: normaliza y agrupa sin datos', () => {
    assert.equal(vehicleKey({ brand: 'SAIC', model: 'Wuling', year: '2008' }), 'saic|wuling|2008');
    assert.equal(vehicleKey({ brand: '  saic  ', model: 'WULING' }), 'saic|wuling');
    assert.equal(vehicleKey({}), 'desconocido');
    assert.equal(vehicleKey({ brand: '   ' }), 'desconocido');
});

test('createLineageStore: recuerda por vehículo y tolera almacenamiento roto', () => {
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    const store = createLineageStore(storage);

    assert.equal(store.get({ brand: 'A' }), null);
    store.remember({ brand: 'A', model: 'B' }, { id: 'lin-1', attempt: 1, captureId: 'cap-a1' });
    const saved = store.get({ brand: 'A', model: 'B' });
    assert.equal(saved.id, 'lin-1');
    assert.equal(saved.attempt, 1);
    assert.equal(saved.captureId, 'cap-a1');
    assert.ok(saved.at > 0);
    // Otro vehículo no se contamina
    assert.equal(store.get({ brand: 'C' }), null);

    // Sin captureId o sin id no guarda basura
    store.remember({ brand: 'D' }, { id: 'lin-2' });
    assert.equal(store.get({ brand: 'D' }), null);

    // Almacenamiento que lanza: no debe romper la captura
    const broken = { getItem() { throw new Error('nope'); }, setItem() { throw new Error('nope'); } };
    const bstore = createLineageStore(broken);
    assert.equal(bstore.get({ brand: 'X' }), null);
    bstore.remember({ brand: 'X' }, { id: 'lin-3', attempt: 1, captureId: 'cap-x' });

    // JSON corrupto en el almacenamiento
    const corrupt = { getItem: () => '{invalid', setItem: () => {} };
    assert.equal(createLineageStore(corrupt).get({ brand: 'Y' }), null);

    // Sin almacenamiento (modo privado)
    assert.equal(createLineageStore(null).get({ brand: 'Z' }), null);
});

test('buildCaptureBundle: incluye la trazabilidad cuando se pasa', () => {
    const r = new FrameRecorder().start();
    r.record({ cmd: '010C', rx: '41 0C 1A F8' });
    r.stop();
    const withLineage = buildCaptureBundle({
        recorder: r,
        lineage: { id: 'lin-abc', attempt: 2, supersedes: 'cap-prev' },
    });
    assert.deepEqual(withLineage.lineage, { id: 'lin-abc', attempt: 2, supersedes: 'cap-prev' });

    const without = buildCaptureBundle({ recorder: r });
    assert.equal(without.lineage, null);

    // attempt inválido → 1; supersedes ausente → null
    const odd = buildCaptureBundle({ recorder: r, lineage: { id: 'lin-q', attempt: -3 } });
    assert.equal(odd.lineage.attempt, 1);
    assert.equal(odd.lineage.supersedes, null);
});

test('captureFileName: nombre seguro con marca de tiempo', () => {
    const name = captureFileName({ createdAt: '2026-12-24T10:00:00.000Z', captureId: 'cap-x/y' });
    assert.match(name, /^obdii-capture-2026-12-24T10-00-00\.000Z-cap-x_y\.json$/);
    assert.doesNotMatch(name, /[:/\\]/);
});

test('runDiscovery: solo lecturas y sondea los PIDs que la ECU declara', async () => {
    const sent = [];
    const elm = {
        connected: true,
        mode: 'obd2',
        async sendRaw(cmd) {
            sent.push(String(cmd).toUpperCase().replace(/\s/g, ''));
            const c = String(cmd).toUpperCase().replace(/\s/g, '');
            if (c === '0100') return '41 00 BE 3F A8 13';   // bitmask de PIDssoportados
            if (/^01[0-9A-F]{2}$/.test(c)) return '41 xx';
            if (c === '03') return '43 00';
            return 'NO DATA';
        },
    };
    const { results, pids } = await runDiscovery(elm, { probeTimeoutMs: 10 });
    assert.ok(results.length > 10);
    assert.ok(pids.length > 0, 'expande los PIDs del 0100');
    // Ningún comando de escritura
    const WRITES = /^(04|11|14FF00|2E|30|31|3B|3D|27|1085|3E)$/;
    assert.deepEqual(sent.filter(c => WRITES.test(c)), [], 'descubrimiento sin escrituras');
    assert.ok(sent.includes('1A81'), 'lee el directorio de identificación');
    assert.ok(sent.includes('2101'), 'sondea el bloque de datos');
});

test('runDiscovery: exige conexión', async () => {
    await assert.rejects(() => runDiscovery({ connected: false }), /conexión/i);
});

test('ELM327.onFrame: graba el bruto y lo normalizado por separado', async () => {
    const sim = new SimTransport();
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    const frames = [];
    elm.onFrame = (f) => frames.push(f);
    await elm.connect(sim);
    await elm.initialize(null);   // el simulador es KWP2000 con ATH1

    const answered = await elm.sendRaw('2101');
    const frame = frames.find(f => f.cmd === '2101');
    assert.ok(frame, 'el comando se grabó');
    // `answered` es lo que devolvió el stack (fotograma KWP ya descodificado);
    // `rx` es lo que dijo el bus, con cabeceras: ahí es donde no se debe perder nada.
    assert.equal(frame.data, answered);
    assert.notEqual(frame.rx, answered);
    assert.match(frame.rx.trim(), /^[0-9A-F]{2}(\s+[0-9A-F]{2})+/);
    assert.ok(frames.some(f => f.cmd === 'ATZ'), 'la inicialización también se graba');
    assert.equal(typeof frames[0].ms, 'number');
    await elm.disconnect();
});

test('ELM327.onFrame: un recorder que falla no rompe el enlace', async () => {
    const sim = new SimTransport();
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    elm.onFrame = () => { throw new Error('recorder roto'); };
    await elm.connect(sim);
    const r = await elm.sendRaw('ATZ');
    assert.match(r, /ELM327/);
    await elm.disconnect();
});

test('FrameRecorder con ATH1: el bruto conserva el fotograma KWP', async () => {
    const r = new FrameRecorder().start();
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    elm.onFrame = (f) => r.record(f);
    const sim = new SimTransport();
    await elm.connect(sim);
    await elm.initialize(null);          // el auto-detect acaba en KWP2000 (ATH1)
    await elm.sendRaw('2101');
    r.stop();
    const frame = r.frames.find(f => f.cmd === '2101');
    assert.ok(frame);
    // Con cabeceras, la respuesta crueba lleva fmt/destino/origen…: es lo que
    // necesita el laboratorio para reproducir la ECU tal cual respondió.
    assert.ok(/^[0-9A-F]{2}(\s+[0-9A-F]{2})+$/.test(frame.rx.trim()), frame.rx);
    assert.equal(frame.status, 'ok');
    await elm.disconnect();
});

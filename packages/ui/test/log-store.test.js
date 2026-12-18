import test from 'node:test';
import assert from 'node:assert/strict';
import { appendLog, clearLog, loadLog, normalizeEntry, pruneEntries, withinDates } from '../src/log-store.js';

/** localStorage mínimo (Map) para las pruebas. */
function storage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: (k) => map.delete(k),
    };
}

test('una cadena se normaliza a entrada de tipo info con fecha', () => {
    const e = normalizeEntry('Hola', 0);
    assert.equal(e.level, 'info');
    assert.equal(e.msg, 'Hola');
    assert.match(e.id, /^log-/);
    assert.ok(e.t > 0);
});

test('se conserva el nivel conocido y se descartan los desconocidos', () => {
    assert.equal(normalizeEntry({ level: 'error', msg: 'x' }).level, 'error');
    assert.equal(normalizeEntry({ level: 'varias', msg: 'x' }).level, 'info');
});

test('guardar y leer devuelve lo mismo, de más nuevo a más viejo', () => {
    const now = Date.now();
    const s = storage();
    appendLog([{ id: 'a', level: 'info', msg: 'uno', t: now - 2000 }], s);
    appendLog([{ id: 'b', level: 'info', msg: 'dos', t: now - 1000 }], s);
    const list = loadLog(s);
    assert.deepEqual(list.map(e => e.id), ['b', 'a']);
});

test('no se duplican entradas con el mismo id', () => {
    const s = storage();
    const one = { id: 'a', level: 'warn', msg: 'aviso', t: Date.now() };
    appendLog([one], s);
    appendLog([one], s);
    assert.equal(loadLog(s).length, 1);
});

test('las entradas antiguas se podan por antigüedad', () => {
    const now = Date.now();
    const old = { id: 'old', level: 'info', msg: 'viejo', t: now - 40 * 24 * 3600 * 1000 };
    const fresh = { id: 'new', level: 'info', msg: 'nuevo', t: now };
    const list = pruneEntries([old, fresh].map(normalizeEntry), { now });
    assert.deepEqual(list.map(e => e.id), ['new']);
});

test('se conservan como máximo 500 entradas, las más recientes', () => {
    const now = Date.now();
    const many = Array.from({ length: 620 }, (_, i) => ({ id: `e${i}`, level: 'info', msg: 'x', t: now - i * 1000 }));
    const list = pruneEntries(many.map(normalizeEntry).reverse(), { now });
    assert.equal(list.length, 500);
    assert.equal(list[0].id, 'e0');
});

test('borrar deja el registro vacío', () => {
    const s = storage();
    appendLog([{ id: 'a', level: 'info', msg: 'uno', t: Date.now() }], s);
    clearLog(s);
    assert.deepEqual(loadLog(s), []);
});

test('un almacenamiento roto no rompe la lectura', () => {
    assert.deepEqual(loadLog({ getItem: () => { throw new Error('bloqueado'); } }), []);
});

test('el filtro por fechas usa días naturales', () => {
    const day = (s) => Date.parse(`${s}T12:00:00`);
    assert.equal(withinDates(day('2026-03-10'), '2026-03-01', '2026-03-31'), true);
    assert.equal(withinDates(day('2026-02-28'), '2026-03-01', '2026-03-31'), false);
    assert.equal(withinDates(day('2026-03-31'), '2026-03-01', '2026-03-31'), true);
    assert.equal(withinDates(day('2026-04-01'), '2026-03-01', '2026-03-31'), false);
    assert.equal(withinDates(day('2020-01-01'), '', ''), true);
});
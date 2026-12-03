import test from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7, isUuid, uuidv7Time } from '../src/ids.js';

const fixedSource = (bytes) => (n) => {
    assert.equal(n, 16);
    return Uint8Array.from(bytes);
};

test('uuidv7 tiene formato RFC 4122 y versión 7', () => {
    const id = uuidv7(1700000000000);
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(isUuid(id), true);
    assert.equal(uuidv7Time(id), 1700000000000);
});

test('uuidv7 respeta los 48 bits de tiempo', () => {
    const id = uuidv7(0x010203040506, fixedSource(Array(16).fill(0xff)));
    assert.equal(id.slice(0, 13), '01020304-0506');
    // versión y variante se fuerzan aunque los bytes aleatorios vengan a 1.
    assert.equal(id[14], '7');
    assert.match(id[19], /[89ab]/);
});

test('uuidv7 es ordenable por tiempo', () => {
    const a = uuidv7(1700000000000);
    const b = uuidv7(1700000000001);
    assert.ok(a < b, `${a} debería ordenar antes de ${b}`);
});

test('isUuid rechaza basura y uuidv7Time ignora otras versiones', () => {
    assert.equal(isUuid('no-es-uuid'), false);
    assert.equal(isUuid(null), false);
    assert.equal(isUuid('00000000-0000-4000-8000-000000000000'), true);
    assert.equal(uuidv7Time('00000000-0000-4000-8000-000000000000'), null);
});

test('uuidv7 rechaza marcas de tiempo inválidas', () => {
    assert.throws(() => uuidv7(-1), /inválida/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createPairingCode, normalizePairingCode, normalizePermissions,
    PAIRING_ALPHABET, PAIRING_CODE_LENGTH, LINK_PERMISSIONS,
} from '../src/pairing.js';

test('createPairingCode: 8 caracteres del alfabeto seguro, determinista con semilla', () => {
    let seq = 0;
    const code = createPairingCode(() => (seq++ % 31) / 31);
    assert.equal(code.length, PAIRING_CODE_LENGTH);
    for (const ch of code) assert.ok(PAIRING_ALPHABET.includes(ch));

    const codes = new Set(Array.from({ length: 200 }, () => createPairingCode()));
    assert.equal(codes.size, 200); // sin repeticiones en 200 tiradas
    for (const c of codes) {
        assert.ok(!/[01ILO]/.test(c), `carácter ambiguo en ${c}`);
    }
});

test('normalizePairingCode: acepta lo dictado con espacios, mayúsculas y guiones', () => {
    assert.equal(normalizePairingCode('a2b3-c4d5'), 'A2B3C4D5');
    assert.equal(normalizePairingCode(' A2b3 c4d5 '), 'A2B3C4D5');
    assert.equal(normalizePairingCode(null), null);
    assert.equal(normalizePairingCode('corto'), null);
    assert.equal(normalizePairingCode('A2B3C4D0'), null); // 0 no está en el alfabeto
    assert.equal(normalizePairingCode('A2B3C4DO'), null); // O no está
    assert.equal(normalizePairingCode('A2B3C4D5X'), null); // longitud
});

test('normalizePermissions: filtra claves desconocidas y completa faltantes', () => {
    assert.deepEqual(
        normalizePermissions({ fuel: true, hack: true }),
        Object.fromEntries(LINK_PERMISSIONS.map(k => [k, k === 'fuel'])),
    );
    const all = Object.fromEntries(LINK_PERMISSIONS.map(k => [k, true]));
    assert.deepEqual(normalizePermissions(null, all), all);
    assert.deepEqual(normalizePermissions({ dtc: 'sí' }).dtc, true);
    assert.deepEqual(normalizePermissions({ dtc: 0 }).dtc, false);
});

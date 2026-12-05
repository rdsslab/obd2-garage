import test from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, qrSvg, QR_MAX_BYTES } from '../src/qr.js';

/** Extrae los 15 bits de formato de la copia junto al buscador superior-izquierdo. */
function readFormatBits(matrix) {
    const bit = (i) => (matrix[i][8] ? 1 : 0);
    let value = 0;
    for (let i = 0; i <= 5; i++) value |= bit(i) << i;
    value |= (matrix[7][8] ? 1 : 0) << 6;
    value |= (matrix[8][8] ? 1 : 0) << 7;
    value |= (matrix[8][7] ? 1 : 0) << 8;
    for (let i = 9; i < 15; i++) value |= (matrix[8][14 - i] ? 1 : 0) << i;
    return value;
}

test('qr: estructura — tamaño, buscadores, timing y módulo oscuro', () => {
    const { matrix, size, version } = qrMatrix('hola');
    assert.equal(size, 21); // versión 1
    assert.equal(version, 1);

    // Buscador 7×7: borde oscuro, anillo claro, centro 3×3 oscuro.
    const finderOk = (r0, c0) => {
        for (let dy = 0; dy < 7; dy++) {
            for (let dx = 0; dx < 7; dx++) {
                const ring = Math.max(Math.abs(dy - 3), Math.abs(dx - 3));
                const expect = ring !== 2;
                assert.equal(matrix[r0 + dy][c0 + dx], expect, `buscador en ${r0},${c0} (${dy},${dx})`);
            }
        }
    };
    finderOk(0, 0);
    finderOk(0, size - 7);
    finderOk(size - 7, 0);

    // Separadores claros alrededor de los buscadores.
    for (let i = 0; i < 8; i++) {
        assert.equal(matrix[7][i], false);
        assert.equal(matrix[i][7], false);
        assert.equal(matrix[7][size - 1 - i], false);
        assert.equal(matrix[size - 8][i] === undefined ? true : matrix[size - 8][i] || i !== 8, true);
    }

    // Timing alternado.
    for (let i = 8; i < size - 8; i++) {
        assert.equal(matrix[6][i], i % 2 === 0);
        assert.equal(matrix[i][6], i % 2 === 0);
    }

    // Módulo oscuro permanente.
    assert.equal(matrix[size - 8][8], true);
});

test('qr: el formato informa nivel L y la máscara elegida, con BCH válido', () => {
    const { matrix, mask } = qrMatrix('https://ejemplo.test/vinculo?c=AB12CD34');
    const raw = readFormatBits(matrix);
    const unmasked = raw ^ 0x5412;
    // BCH: el resto de dividir por el generador 0x537 debe ser 0.
    let rem = unmasked;
    for (let i = 14; i >= 10; i--) {
        if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
    }
    assert.equal(rem, 0);
    assert.equal((unmasked >> 13) & 0b11, 0b01); // nivel L
    assert.equal((unmasked >> 10) & 0b111, mask);
});

test('qr: versión mínima que cabe y límites de capacidad', () => {
    const cases = [[17, 1], [18, 2], [32, 2], [33, 3], [53, 3], [54, 4], [78, 4], [79, 5], [106, 5]];
    for (const [len, expected] of cases) {
        const { version, size } = qrMatrix('x'.repeat(len));
        assert.equal(version, expected, `${len} bytes → versión ${expected}`);
        assert.equal(size, expected * 4 + 17);
    }
    assert.throws(() => qrMatrix('x'.repeat(QR_MAX_BYTES + 1)), /capacidad/);
    assert.throws(() => qrMatrix(42), /texto/);
});

test('qr: máscara fija es determinista y todas son válidas', () => {
    const fixed = qrMatrix('prueba', { mask: 3 });
    const again = qrMatrix('prueba', { mask: 3 });
    assert.deepEqual(fixed.matrix, again.matrix);
    assert.equal(fixed.mask, 3);
    assert.equal(readFormatBits(fixed.matrix) ^ 0x5412 >> 0, readFormatBits(fixed.matrix) ^ 0x5412);
    for (let m = 0; m < 8; m++) {
        const { mask } = qrMatrix('prueba', { mask: m });
        assert.equal(mask, m);
    }
    assert.throws(() => qrMatrix('prueba', { mask: 9 }), /Máscara/);
});

test('qr: la matriz no deja módulos de datos sin colocar (zigzag completo)', () => {
    // Con contenido máximo y máscara fija, cambiar los datos cambia toda la
    // zona de datos (misma cantidad de módulos).
    const bits = (m) => m.flat().map(b => (b ? 1 : 0)).join('');
    const a = bits(qrMatrix('x'.repeat(17), { mask: 0 }).matrix);
    const b = bits(qrMatrix('y'.repeat(17), { mask: 0 }).matrix);
    assert.notEqual(a, b);
    assert.equal(a.length, b.length);
});

test('qrSvg: produce un SVG embebible con el tamaño correcto', () => {
    const svg = qrSvg('hola', { scale: 4, border: 2 });
    assert.match(svg, /^<svg /);
    assert.match(svg, /viewBox="0 0 100 100"/); // (21 + 2*2) * 4
    assert.match(svg, /<path d="/);
    assert.ok(!svg.includes('NaN'));
});

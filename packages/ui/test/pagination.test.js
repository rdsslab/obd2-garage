import test from 'node:test';
import assert from 'node:assert/strict';
import { setLang } from '../src/i18n.js';
import { PAGE_SIZES, paginate, renderPager } from '../src/pagination.js';

/** Contenedor mínimo para renderPager: guarda innerHTML y el estado hidden. */
function box() {
    return {
        hidden: false,
        html: '',
        classList: { add() {} },
        set innerHTML(v) { this.html = v; },
        get innerHTML() { return this.html; },
        querySelector: () => null,
    };
}

test('la primera página trae los primeros 20 elementos', () => {
    const items = Array.from({ length: 45 }, (_, i) => i);
    const p = paginate(items, 1, 20);
    assert.equal(p.items.length, 20);
    assert.equal(p.items[0], 0);
    assert.equal(p.items[19], 19);
    assert.equal(p.from, 1);
    assert.equal(p.to, 20);
    assert.equal(p.total, 45);
    assert.equal(p.pages, 3);
});

test('la última página trae el resto y no se pasa de rango', () => {
    const p = paginate(Array.from({ length: 45 }, (_, i) => i), 3, 20);
    assert.equal(p.items.length, 5);
    assert.equal(p.from, 41);
    assert.equal(p.to, 45);
});

test('una página fuera de rango cae a la última válida', () => {
    const p = paginate(Array.from({ length: 45 }, (_, i) => i), 99, 20);
    assert.equal(p.page, 3);
    assert.equal(p.items.length, 5);
});

test('sin elementos la página es 1 de 1 y no hay rango', () => {
    const p = paginate([], 1, 20);
    assert.equal(p.page, 1);
    assert.equal(p.pages, 1);
    assert.equal(p.total, 0);
    assert.equal(p.from, 0);
});

test('un tamaño de página inválido vuelve a 20', () => {
    const p = paginate(new Array(50), 1, 0);
    assert.equal(p.size, 20);
    assert.equal(p.items.length, 20);
});

test('los controles se ocultan cuando no hay nada que paginar', () => {
    setLang('es');
    const empty = box();
    renderPager(empty, paginate([], 1, 20));
    assert.equal(empty.hidden, true);
    assert.equal(empty.html, '');

    const few = box();
    renderPager(few, paginate(new Array(5), 1, 20));
    assert.equal(few.hidden, true);   // 5 registros caben en una página

    const many = box();
    renderPager(many, paginate(new Array(45), 1, 20));
    assert.equal(many.hidden, false);
    assert.match(many.html, /1–20 de 45/);
    assert.match(many.html, /Página 1 de 3/);
    assert.match(many.html, /data-pager-size/);
});

test('los tamaños de página por defecto son 20, 50 y 100', () => {
    assert.deepEqual(PAGE_SIZES, [20, 50, 100]);
});
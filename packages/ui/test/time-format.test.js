import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, dateTime, day } from '../src/time-format.js';

const at = new Date(2026, 0, 2, 9, 5, 42).getTime();

test('clock formats local time as HH:mm without seconds', () => {
    assert.equal(clock(at), '09:05');
    assert.equal(clock(new Date(2026, 5, 30, 23, 59)), '23:59');
});

test('clock is empty instead of "Invalid Date" for bad values', () => {
    assert.equal(clock(undefined), '');
    assert.equal(clock(null), '');
    assert.equal(clock('no-es-fecha'), '');
    assert.equal(clock(''), '');
    // Cadenas ISO también se aceptan.
    assert.equal(clock('2026-01-02T09:05:00'), '09:05');
});

test('day and dateTime use the local zero-padded form', () => {
    assert.equal(day(at), '2026-01-02');
    assert.equal(dateTime(at), '2026-01-02 09:05');
    assert.equal(dateTime(undefined), '');
    assert.equal(dateTime('not-a-date'), '');
});
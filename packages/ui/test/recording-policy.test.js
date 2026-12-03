import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BLOCK_LIMITS, rotationReason, shouldRotate } from '../src/recording-policy.js';

const NOW = 1_000_000_000_000;

test('rota al llegar a 2.000 muestras antes del tiempo máximo', () => {
    assert.equal(shouldRotate({ startedAt: NOW - 1000, samples: 2000, now: NOW }), true);
    assert.equal(rotationReason({ startedAt: NOW - 1000, samples: 2000, now: NOW }), 'samples');
    assert.equal(shouldRotate({ startedAt: NOW - 1000, samples: 1999, now: NOW }), false);
});

test('rota al cumplir los 10 minutos aunque haya pocas muestras', () => {
    const tenMinutes = 10 * 60 * 1000;
    assert.equal(shouldRotate({ startedAt: NOW - tenMinutes, samples: 10, now: NOW }), true);
    assert.equal(rotationReason({ startedAt: NOW - tenMinutes, samples: 10, now: NOW }), 'time');
    assert.equal(shouldRotate({ startedAt: NOW - tenMinutes + 1, samples: 10, now: NOW }), false);
});

test('una grabación sin inicio válido no rota', () => {
    assert.equal(shouldRotate({ startedAt: null, samples: 5000, now: NOW }), false);
    assert.equal(shouldRotate({ startedAt: 0, samples: 5000, now: NOW }), false);
    assert.equal(DEFAULT_BLOCK_LIMITS.maxSamples, 2000);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    consumptionFromKmPerUsGallon, consumptionToKmPerUsGallon, DEFAULT_SETTINGS, fromKm,
    fromUsGallons, normalizeSettings, priceFromUsGallon, priceToUsGallon, toKm, toUsGallons,
} from '../src/units.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('normalizeSettings keeps valid units and falls back on unknown values', () => {
    assert.deepEqual(normalizeSettings(), DEFAULT_SETTINGS);
    assert.deepEqual(normalizeSettings({
        currency: ' cop ', distanceUnit: 'mi', volumeUnit: 'l', consumptionUnit: 'l_100km',
    }), {
        currency: 'COP', distanceUnit: 'mi', volumeUnit: 'l', consumptionUnit: 'l_100km',
    });
    assert.deepEqual(normalizeSettings({
        currency: '', distanceUnit: 'yards', volumeUnit: 'barrels', consumptionUnit: 'x',
    }), DEFAULT_SETTINGS);
});

test('distance conversion round-trips between km and miles', () => {
    close(toKm(100, 'mi'), 160.9344);
    close(fromKm(160.9344, 'mi'), 100);
    assert.equal(toKm('', 'km'), null);
    assert.equal(fromKm(null, 'mi'), null);
});

test('volume conversion uses US gallons as the canonical unit', () => {
    close(toUsGallons(1, 'l'), 0.2641720523581484);
    close(toUsGallons(1, 'gal_uk'), 1.2009499255398, 1e-9);
    close(fromUsGallons(1, 'l'), 3.785411784);
    close(fromUsGallons(1, 'gal_uk'), 0.8326741846289888);
    close(fromUsGallons(toUsGallons(7.5, 'l'), 'l'), 7.5);
});

test('price per volume converts in the opposite direction to volume', () => {
    close(priceFromUsGallon(4, 'l'), 4 / 3.785411784);
    close(priceFromUsGallon(4, 'gal_us'), 4);
    close(priceToUsGallon(priceFromUsGallon(4, 'gal_uk'), 'gal_uk'), 4);
});

test('consumption converts from km per US gallon to every supported unit', () => {
    const kmPerGal = 25;
    close(consumptionFromKmPerUsGallon(kmPerGal, 'km_l'), 25 / 3.785411784);
    close(consumptionFromKmPerUsGallon(kmPerGal, 'l_100km'), 100 / (25 / 3.785411784));
    close(consumptionFromKmPerUsGallon(kmPerGal, 'mpg_us'), 25 / 1.609344);
    close(consumptionFromKmPerUsGallon(kmPerGal, 'mpg_uk'), 25 * 1.2009499255398 / 1.609344);
    for (const unit of ['km_l', 'l_100km', 'mpg_us', 'mpg_uk']) {
        close(consumptionToKmPerUsGallon(consumptionFromKmPerUsGallon(kmPerGal, unit), unit), kmPerGal);
    }
    assert.equal(consumptionFromKmPerUsGallon(0, 'km_l'), null);
    assert.equal(consumptionToKmPerUsGallon(-1, 'mpg_us'), null);
});

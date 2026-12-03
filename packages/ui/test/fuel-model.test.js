import test from 'node:test';
import assert from 'node:assert/strict';
import {
    addMonthsTimestamp, deriveFuelFields, effectiveGallons, fuelMetrics, latestEffectiveKm, liveFuelEstimate, localDateTime,
    maintenanceCost, maintenanceStatus,
} from '../src/fuel-model.js';

test('deriveFuelFields fills whichever of total, gallons or price is missing', () => {
    assert.deepEqual(deriveFuelFields({ totalPaid: 50, gallons: 10 }), {
        totalPaid: 50, gallons: 10, pricePerGallon: 5,
    });
    assert.deepEqual(deriveFuelFields({ totalPaid: 50, pricePerGallon: 5 }), {
        totalPaid: 50, gallons: 10, pricePerGallon: 5,
    });
    assert.deepEqual(deriveFuelFields({ gallons: 10, pricePerGallon: 5 }), {
        totalPaid: 50, gallons: 10, pricePerGallon: 5,
    });
    // With all three present, total + gallons win (what the form asks for).
    assert.equal(deriveFuelFields({ totalPaid: 50, gallons: 10, pricePerGallon: 99 }).pricePerGallon, 5);
});

test('effectiveGallons corrects a partial fill using the level AFTER refuelling', () => {
    assert.equal(effectiveGallons({ gallons: 10, levelAfter: 100 }), 10);
    assert.equal(effectiveGallons({ gallons: 10, levelAfter: 50 }), 20);
    assert.equal(effectiveGallons({ gallons: 10, levelAfter: 25 }), 40);
    assert.equal(effectiveGallons({ gallons: 0, levelAfter: 50 }), 0);
});

test('fuelMetrics builds km/gal and money/km from consecutive refuels', () => {
    const logs = [
        { date: '2026-01-01', time: '08:00', km: 1000, gallons: 10, totalPaid: 30, pricePerGallon: 3, levelAfter: 100 },
        { date: '2026-01-02', time: '08:00', km: 1300, gallons: 12, totalPaid: 36, pricePerGallon: 3, levelAfter: 100 },
        { date: '2026-01-03', time: '08:00', km: 1600, gallons: 10, totalPaid: 40, pricePerGallon: 4, levelAfter: 100 },
    ];
    const m = fuelMetrics(logs);
    assert.equal(m.segments.length, 2);
    assert.equal(m.segments[0].distanceKm, 300);
    assert.equal(m.segments[0].kmPerGal, 25);
    assert.equal(m.segments[0].costPerKm, 0.12);
    assert.equal(m.latestKmPerGal, 30);
    assert.equal(m.kmPerGal, 27.273);
    assert.equal(m.costPerKm, 0.1267);
});

test('a partial fill lowers the derived km/gal', () => {
    const logs = [
        { date: '2026-01-01', km: 1000, gallons: 10, totalPaid: 30, levelAfter: 100 },
        { date: '2026-01-02', km: 1300, gallons: 12, totalPaid: 36, levelAfter: 50 },
    ];
    const m = fuelMetrics(logs);
    assert.equal(m.segments[0].effectiveGallons, 24);
    assert.equal(m.segments[0].kmPerGal, 12.5);
});

test('live estimate adjusts the base economy minimally and handles engine states', () => {
    const m = { kmPerGal: 30, latestPricePerGallon: 3 };
    const sample = { fields: [
        { name: 'Vehicle Speed (ECU)', value: 100, source: 'ecu' },
        { name: 'Throttle Position', value: 50 },
        { name: 'Engine State', value: 'carga parcial' },
    ] };
    const live = liveFuelEstimate(sample, m);
    assert.equal(live.reason, 'ok');
    assert.ok(live.factor > 1 && live.factor < 1.3);
    assert.ok(live.kmPerGal < 30 && live.kmPerGal > 20);
    assert.ok(live.costPerKm > 3 / 30);

    assert.equal(liveFuelEstimate({ fields: [{ name: 'Engine State', value: 'parado' }] }, m).reason, 'stopped');
    assert.equal(liveFuelEstimate({ fields: [{ name: 'Engine State', value: 'corte combustible (desaceleración)' }] }, m).reason, 'fuel-cut');
    const idle = liveFuelEstimate({ fields: [
        { name: 'Vehicle Speed (ECU)', value: 0 }, { name: 'Engine State', value: 'ralentí' },
    ] }, m);
    assert.equal(idle.reason, 'idle');
    assert.equal(idle.kmPerGal, 0);
    assert.equal(liveFuelEstimate({}, {}).reason, 'no-history');
});

test('localDateTime uses local components, not UTC', () => {
    const d = new Date(2026, 0, 2, 9, 5);
    assert.deepEqual(localDateTime(d), { date: '2026-01-02', time: '09:05' });
});

test('latestEffectiveKm picks the newer of refuels and manual adjustments', () => {
    const profile = { initialKm: 1000 };
    const fuel = [
        { date: '2026-01-01', time: '08:00', km: 1300 },
        { date: '2026-01-03', time: '08:00', km: 1600 },
    ];
    const manual = [
        { date: '2026-01-02', time: '08:00', km: 1400 },
        { date: '2026-01-04', time: '08:00', km: 1700 },
    ];
    assert.equal(latestEffectiveKm(profile, fuel, manual).km, 1700);
    assert.equal(latestEffectiveKm(profile, fuel, manual).source, 'manual');

    const manualOlder = [{ date: '2026-01-02', time: '08:00', km: 1400 }];
    assert.equal(latestEffectiveKm(profile, fuel, manualOlder).km, 1600);
    assert.equal(latestEffectiveKm(profile, fuel, manualOlder).source, 'fuel');

    // Igual marca de tiempo: gana el ajuste manual.
    const manualSameTime = [{ date: '2026-01-03', time: '08:00', km: 1650 }];
    assert.equal(latestEffectiveKm(profile, fuel, manualSameTime).source, 'manual');
    assert.equal(latestEffectiveKm(profile, fuel, manualSameTime).km, 1650);
});

test('latestEffectiveKm falls back to the initial odometer when there are no entries', () => {
    const fromProfile = latestEffectiveKm({ initialKm: 900 }, [], []);
    assert.deepEqual(
        { km: fromProfile.km, source: fromProfile.source, t: fromProfile.t, entry: fromProfile.entry },
        { km: 900, source: 'initial', t: 0, entry: null },
    );
    assert.equal(latestEffectiveKm(null, [], []).km, 0);
    // Entradas sin fecha/hora no cuentan como "más recientes".
    assert.equal(latestEffectiveKm({ initialKm: 900 }, [{ km: 5000 }], [{ time: '08:00', km: 6000 }]).km, 900);
});

test('latestEffectiveKm includes maintenance by most recent date/time', () => {
    const profile = { initialKm: 1000 };
    const fuel = [{ date: '2026-01-03', time: '08:00', km: 1600 }];
    const manual = [{ date: '2026-01-02', time: '08:00', km: 1400 }];
    const maint = [{ date: '2026-01-04', time: '08:00', km: 1800 }];
    assert.equal(latestEffectiveKm(profile, fuel, manual, maint).km, 1800);
    assert.equal(latestEffectiveKm(profile, fuel, manual, maint).source, 'maintenance');

    // En empate, manual > mantenimiento > tanqueo.
    const sameTime = '2026-01-05';
    const at = { date: sameTime, time: '09:00' };
    assert.equal(latestEffectiveKm(profile, [{ ...at, km: 2000 }], [{ ...at, km: 2100 }], [{ ...at, km: 2200 }]).source, 'manual');
    assert.equal(latestEffectiveKm(profile, [{ ...at, km: 2000 }], [], [{ ...at, km: 2200 }]).source, 'maintenance');
    assert.equal(latestEffectiveKm(profile, [{ ...at, km: 2000 }], [], [{ ...at, km: 2200 }]).km, 2200);
});

test('maintenanceStatus reports due/soon/ok/na based on current km', () => {
    assert.equal(maintenanceStatus({ km: 1000, durationKm: 5000, alertEnabled: true }, 5900).state, 'soon');
    assert.equal(maintenanceStatus({ km: 1000, durationKm: 5000, alertEnabled: true }, 6100).state, 'due');
    assert.equal(maintenanceStatus({ km: 1000, durationKm: 5000, alertEnabled: true }, 2000).state, 'ok');
    assert.equal(maintenanceStatus({ km: 1000, durationKm: 5000, alertEnabled: false }, 7000).state, 'na');
    assert.equal(maintenanceStatus({ km: 1000, durationKm: null, alertEnabled: true }, 7000).state, 'na');
    const due = maintenanceStatus({ km: 1000, durationKm: 5000, alertEnabled: true }, 6300);
    assert.equal(due.dueKm, 6000);
    assert.equal(due.overdueKm, 300);
});

test('addMonthsTimestamp clamps the day when the target month is shorter', () => {
    const jan31 = new Date(2026, 0, 31, 12, 0, 0).getTime();
    const feb = new Date(addMonthsTimestamp(jan31, 1));
    assert.equal(feb.getMonth(), 1);
    assert.equal(feb.getDate(), 28);

    const leap = new Date(2028, 0, 31, 12, 0, 0).getTime();
    assert.equal(new Date(addMonthsTimestamp(leap, 1)).getDate(), 29);
    assert.equal(addMonthsTimestamp(0, 3), null);
    assert.equal(addMonthsTimestamp(Date.now(), 0), null);
});

test('maintenanceStatus also warns by months, using an injectable clock', () => {
    const entry = {
        date: '2026-01-01', time: '08:00', km: 1000, intervalMonths: 6, alertEnabled: true,
    };
    const whileOpen = maintenanceStatus(entry, 1000, { now: Date.parse('2026-02-01T08:00:00') });
    assert.equal(whileOpen.state, 'ok');
    assert.equal(whileOpen.dueAt, new Date(2026, 6, 1, 8, 0, 0).getTime());
    assert.equal(whileOpen.daysLeft, 150);

    const soon = maintenanceStatus(entry, 1000, { now: Date.parse('2026-06-01T08:00:00') });
    assert.equal(soon.state, 'soon');
    assert.equal(soon.daysLeft, 30);

    const overdue = maintenanceStatus(entry, 1000, { now: Date.parse('2026-07-03T08:00:00') });
    assert.equal(overdue.state, 'due');
    assert.equal(overdue.overdueDays, 2);

    // Sin aviso activo el estado es "na" aunque haya intervalos.
    assert.equal(maintenanceStatus({ ...entry, alertEnabled: false }, 1000, { now: Date.parse('2026-07-05') }).state, 'na');
});

test('maintenanceCost uses the manual total or labor plus parts', () => {
    assert.equal(maintenanceCost({ totalCost: 120, laborCost: 50, partsCost: 80 }), 120);
    assert.equal(maintenanceCost({ laborCost: 50, partsCost: 80 }), 130);
    assert.equal(maintenanceCost({ partsCost: 80 }), 80);
    assert.equal(maintenanceCost({}), null);
});

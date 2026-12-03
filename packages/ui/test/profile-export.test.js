import test from 'node:test';
import assert from 'node:assert/strict';
import { FuelStore } from '../src/fuel-store.js';
import { buildVehicleReport } from '../src/profile-export.js';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

function seed() {
    const store = new FuelStore(new MemoryStorage());
    const a = store.saveProfile({ name: 'Auto <A>', fuelType: 'type2', tankCapacity: 12, initialKm: 1000 });
    const b = store.saveProfile({ name: 'Otro', fuelType: 'type1', tankCapacity: 10, initialKm: 0 });
    store.saveOdometer({ profileId: a.id, date: '2026-01-02', time: '08:00', km: 1300, notes: 'viaje' });
    store.saveFuel({ profileId: a.id, date: '2026-01-02', time: '08:10', km: 1300, gallons: 10, totalPaid: 45, pricePerGallon: 4.5, levelAfter: 100, fuelType: 'type2' });
    store.saveMaintenance({ profileId: a.id, date: '2026-01-03', time: '09:00', km: 1300, type: 'oil', durationKm: 5000, alertEnabled: true, notes: 'aceite sintético' });
    store.saveExpense({ profileId: a.id, date: '2026-01-04', time: '10:00', amount: 30, category: 'insurance', vendor: 'Aseguradora' });
    store.saveDtc({
        profileId: a.id, createdAt: Date.parse('2026-01-03T10:00:00'), source: 'SIM',
        dtcs: [{ code: 'P0301', detail: '01', present: true, milOn: true, info: { description: 'Misfire' } }], errors: [],
    });
    store.saveEcu({ profileId: a.id, createdAt: 1000, profile: { name: 'KWP', vehicle: 'Auto' }, entries: [{ name: 'VIN', text: 'ABC123', hex: '414243' }] });
    store.saveTripLink(a.id, 'local-a');
    store.saveTripLink(a.id, 'server-a');
    store.saveTripLink(b.id, 'server-b');
    return { store, a, b };
}

const trips = {
    backend: {
        status: { recording: false },
        async list() {
            return [
                { id: 'local-a', startedAt: 1000, samples: 12, bytes: 2400, meta: { vehiculoId: 'seed-a' } },
                { id: 'local-b', startedAt: 2000, samples: 3, meta: { vehiculoId: 'seed-b' } },
                { id: 'local-c', startedAt: 3000, samples: 5, meta: {} },
            ];
        },
        async records() { return [{ t: 1, rpm: 800 }, { t: 2, rpm: 900 }]; },
    },
};

const client = {
    capabilities: { serverTrips: true },
    async tripList() { return [{ id: 'server-a', startedAt: 4000, samples: 99 }, { id: 'server-b', startedAt: 5000, samples: 1 }]; },
    tripCsvUrl(id) { return `/api/trips/${id}.csv`; },
};

test('buildVehicleReport gathers only the data of the selected vehicle', async () => {
    const { store, a } = seed();
    // Los id reales son UUID; el backend de prueba usa los del enlace guardado.
    trips.backend.list = async () => [
        { id: 'local-a', startedAt: 1000, samples: 12, bytes: 2400, meta: { vehiculoId: a.id } },
        { id: 'local-b', startedAt: 2000, samples: 3, meta: { vehiculoId: 'otro' } },
    ];
    const report = await buildVehicleReport({
        store, profileId: a.id, client, trips,
        fetchText: async (url) => `csv:${url}`,
    });

    const data = JSON.parse(report.json);
    assert.equal(data.type, 'obdii-vehicle-export');
    assert.equal(data.profile.name, 'Auto <A>');
    assert.equal(data.metrics.count, 1);
    assert.equal(data.metrics.latestKmPerGal, null);
    assert.equal(data.manualKm.length, 1);
    assert.equal(data.refuels.length, 1);
    assert.equal(data.expenses.length, 1);
    assert.equal(data.expenses[0].category, 'insurance');
    assert.equal(data.settings.distanceUnit, 'km');
    assert.ok(data.catalogs.fuelTypes.length > 0);
    assert.equal(data.maintenance.length, 1);
    assert.equal(data.maintenance[0].type, 'oil');
    assert.equal(data.dtcHistory[0].dtcs[0].code, 'P0301');
    assert.equal(data.ecuHistory[0].entries[0].text, 'ABC123');
    assert.equal(data.recordings.local.length, 1);
    assert.equal(data.recordings.local[0].records.length, 2);
    assert.equal(data.recordings.server.length, 1);
    assert.equal(data.recordings.server[0].csv, 'csv:/api/trips/server-a.csv');
    assert.equal(report.recordings.length, 2);
    assert.match(report.filenameBase, /^obdii_Auto_A\d{4}-\d{2}-\d{2}$/);
});

test('HTML report is readable and escapes vehicle data', async () => {
    const { store, a } = seed();
    const report = await buildVehicleReport({
        store, profileId: a.id, client: null, trips: null,
    });
    assert.match(report.html, /<!doctype html>/);
    assert.match(report.html, /Auto &lt;A&gt;/);
    assert.match(report.html, /Historial de códigos de error/);
    assert.match(report.html, /P0301/);
    assert.match(report.html, /ABC123/);
    assert.match(report.html, /Historial de tanqueo/);
    assert.match(report.html, /Otros gastos/);
    assert.match(report.html, /Seguro/);
    assert.match(report.html, /Mantenimiento del vehículo/);
    assert.match(report.html, /Cambio de aceite de motor/);
});

test('custom catalog names replace the default translations in the HTML report', async () => {
    const { store, a } = seed();
    store.saveFuelType({ code: 'gasoline', name: 'Nafta premium', customName: true });
    store.saveMaintenanceType({ code: 'oil', name: 'Aceite 5W-30', category: 'preventive', customName: true });
    const report = await buildVehicleReport({ store, profileId: a.id, client: null, trips: null });
    assert.match(report.html, /Nafta premium/);
    assert.match(report.html, /Aceite 5W-30/);
    assert.doesNotMatch(report.html, /Cambio de aceite de motor/);
});

test('export without a profile still produces an empty report', async () => {
    const store = new FuelStore(new MemoryStorage());
    const report = await buildVehicleReport({ store, profileId: 'none' });
    assert.equal(JSON.parse(report.json).profile, null);
    assert.match(report.html, /Sin datos\./);
});

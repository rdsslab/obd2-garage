import test from 'node:test';
import assert from 'node:assert/strict';
import { FuelStore } from '../src/fuel-store.js';
import { buildVehicleReport, buildBackup } from '../src/profile-export.js';
import { detectImportKind, importDocument, parseImportText } from '../src/profile-import.js';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

function seed() {
    const store = new FuelStore(new MemoryStorage());
    const a = store.saveProfile({ name: 'Auto', fuelType: 'gasoline', tankCapacity: 12, initialKm: 1000 });
    store.saveOdometer({ profileId: a.id, date: '2026-01-02', time: '08:00', km: 1300, notes: 'viaje' });
    store.saveFuel({ profileId: a.id, date: '2026-01-02', time: '08:10', km: 1300, gallons: 10, totalPaid: 45, pricePerGallon: 4.5, levelAfter: 100, fuelType: 'gasoline' });
    store.saveExpense({ profileId: a.id, date: '2026-01-04', time: '10:00', amount: 30, category: 'insurance', vendor: 'Aseguradora' });
    store.saveMaintenance({ profileId: a.id, date: '2026-01-03', time: '09:00', km: 1300, type: 'oil', durationKm: 5000, intervalMonths: 6, alertEnabled: true });
    store.saveDtc({
        profileId: a.id, createdAt: Date.parse('2026-01-03T10:00:00'), source: 'SIM',
        dtcs: [{ code: 'P0301', present: true, milOn: true, info: { description: 'Misfire' } }], errors: [],
    });
    store.saveEcu({ profileId: a.id, createdAt: 1000, profile: { name: 'KWP', vehicle: 'Auto' }, entries: [{ name: 'VIN', text: 'ABC123', hex: '414243' }] });
    store.saveAnomaly({ profileId: a.id, createdAt: 2000, rule: 'coolant', severity: 'high', value: 108, message: 'caliente' });
    return { store, a };
}

async function vehicleExport() {
    const { store, a } = seed();
    const report = await buildVehicleReport({ store, profileId: a.id, client: null, trips: null });
    return { doc: JSON.parse(report.json), source: store, profile: a };
}

test('detecta el tipo de documento y rechaza archivos ajenos', () => {
    assert.equal(detectImportKind({ type: 'obdii-vehicle-export' }), 'vehicle');
    assert.equal(detectImportKind({ type: 'obdii-garage-backup' }), 'backup');
    assert.equal(detectImportKind({ profiles: [] }), 'backup');
    assert.equal(detectImportKind({ profile: {} }), 'vehicle');
    assert.equal(detectImportKind({ hello: 'world' }), null);
    assert.throws(() => parseImportText(''), /vacío/);
    assert.throws(() => parseImportText('{'), /JSON válido/);
    assert.throws(() => parseImportText('{"hello":1}'), /exportación/);
});

test('importa un vehículo exportado en un dispositivo vacío', async () => {
    const { doc } = await vehicleExport();
    const target = new FuelStore(new MemoryStorage());
    const summary = importDocument(target, parseImportText(JSON.stringify(doc)));

    assert.equal(summary.kind, 'vehicle');
    assert.equal(summary.profiles, 1);
    assert.equal(summary.odometer, 1);
    assert.equal(summary.fuel, 1);
    assert.equal(summary.expenses, 1);
    assert.equal(summary.maintenance, 1);
    assert.equal(summary.dtc, 1);
    assert.equal(summary.ecu, 1);
    assert.equal(summary.anomalies, 1);
    assert.equal(summary.skipped, 0);

    const restored = target.profiles()[0];
    assert.equal(restored.name, 'Auto');
    assert.equal(restored.tankCapacity, 12);
    assert.equal(target.activeProfileId, restored.id);
    assert.equal(target.odometer(restored.id).length, 1);
    assert.equal(target.fuelLogs(restored.id)[0].gallons, 10);
    assert.equal(target.expenses(restored.id)[0].category, 'insurance');
    assert.equal(target.maintenance(restored.id)[0].intervalMonths, 6);
    assert.equal(target.dtcLogs(restored.id)[0].dtcs[0].code, 'P0301');
    assert.equal(target.ecuLogs(restored.id)[0].entries[0].text, 'ABC123');
    assert.equal(target.anomalyLogs(restored.id)[0].rule, 'coolant');
});

test('reimportar el mismo JSON no duplica registros', async () => {
    const { doc } = await vehicleExport();
    const target = new FuelStore(new MemoryStorage());
    importDocument(target, doc);
    const before = target.read();
    const summary = importDocument(target, doc);
    const after = target.read();

    assert.equal(summary.profiles, 0);
    assert.equal(summary.mergedProfiles, 1);
    assert.equal(summary.fuel, 0);
    assert.equal(summary.expenses, 0);
    assert.equal(summary.maintenance, 0);
    assert.equal(summary.dtc, 0);
    assert.equal(summary.anomalies, 0);
    assert.ok(summary.skipped >= 6);
    assert.equal(after.profiles.length, before.profiles.length);
    assert.equal(after.fuel.length, before.fuel.length);
    assert.equal(after.expenses.length, before.expenses.length);
    assert.equal(after.maintenance.length, before.maintenance.length);
    assert.equal(after.dtc.length, before.dtc.length);
    assert.equal(after.anomalies.length, before.anomalies.length);
});

test('un respaldo completo restaura todos los vehículos y sus catálogos', () => {
    const { store, a } = seed();
    const b = store.saveProfile({ name: 'Otro', fuelType: 'diesel', tankCapacity: 50, initialKm: 0 });
    store.saveFuel({ profileId: b.id, date: '2026-02-01', time: '10:00', km: 100, gallons: 20, totalPaid: 60, fuelType: 'diesel' });
    store.saveFuelType({ code: 'gasoline', name: 'Nafta', customName: true });
    store.setSettings({ distanceUnit: 'mi', volumeUnit: 'l', consumptionUnit: 'l_100km' });

    const backup = JSON.parse(buildBackup(store).json);
    assert.equal(backup.type, 'obdii-garage-backup');

    const target = new FuelStore(new MemoryStorage());
    const summary = importDocument(target, parseImportText(JSON.stringify(backup)));
    assert.equal(summary.profiles, 2);
    assert.equal(summary.fuel, 2);
    assert.equal(target.profiles().length, 2);
    assert.equal(target.settings.distanceUnit, 'mi');
    assert.equal(target.fuelType('gasoline').name, 'Nafta');
    assert.equal(target.fuelType('gasoline').customName, true);
    assert.ok(target.profile(a.id));
});

test('un documento inválido no modifica el almacenamiento', () => {
    const target = new FuelStore(new MemoryStorage());
    const before = target.read();
    assert.throws(() => importDocument(target, { type: 'otra-cosa' }), /exportación/);
    assert.equal(target.read().profiles.length, before.profiles.length);
});

test('importar en un vehículo existente conserva los datos propios del dispositivo', async () => {
    const { doc, profile } = await vehicleExport();
    const target = new FuelStore(new MemoryStorage());
    const existing = target.saveProfile({ name: 'Auto', fuelType: 'gasoline', tankCapacity: 12, initialKm: 1000, notes: 'local' });
    // Mismo id que el export para simular la misma copia del vehículo.
    target.update(s => { s.profiles[0].id = profile.id; s.activeProfileId = profile.id; });
    const summary = importDocument(target, doc);
    assert.equal(summary.mergedProfiles, 1);
    assert.equal(target.profiles()[0].notes, 'local');
    assert.equal(target.fuelLogs(profile.id).length, 1);
    assert.ok(existing);
});

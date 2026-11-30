import test from 'node:test';
import assert from 'node:assert/strict';
import { FuelStore, FUEL_KEY } from '../src/fuel-store.js';
import { fuelMetrics } from '../src/fuel-model.js';

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

test('FuelStore persists profiles, odometer and refuels, including currency', () => {
    const storage = new MemoryStorage();
    const store = new FuelStore(storage);

    store.setCurrency('COP');
    const profile = store.saveProfile({
        name: 'Magnus', fuelType: 'type2', tankCapacity: 12, initialKm: 1000,
    });
    assert.equal(store.activeProfileId, profile.id);

    store.saveOdometer({ profileId: profile.id, date: '2026-01-01', time: '08:00', km: 1000 });
    store.saveOdometer({ profileId: profile.id, date: '2026-01-02', time: '08:00', km: 1300, notes: 'viaje' });
    assert.equal(store.latestOdometer(profile.id).km, 1300);
    assert.equal(store.odometer(profile.id).length, 2);

    store.saveFuel({ profileId: profile.id, date: '2026-01-01', time: '08:10', km: 1000, gallons: 10, totalPaid: 50, pricePerGallon: 5, levelAfter: 100 });
    store.saveFuel({ profileId: profile.id, date: '2026-01-02', time: '08:10', km: 1300, gallons: 12, totalPaid: 60, pricePerGallon: 5, levelAfter: 100 });
    assert.equal(store.fuelLogs(profile.id).length, 2);

    const m = fuelMetrics(store.fuelLogs(profile.id));
    assert.equal(m.latestKmPerGal, 25);
    assert.equal(m.latestCostPerKm, 0.2);

    // A new instance reads the same document from storage.
    const reloaded = new FuelStore(storage);
    assert.equal(reloaded.currency, 'COP');
    assert.equal(reloaded.profiles()[0].name, 'Magnus');
    assert.equal(reloaded.fuelLogs().length, 2);
    assert.ok(storage.getItem(FUEL_KEY));
});

test('deleting a profile removes its odometer and fuel records', () => {
    const store = new FuelStore(new MemoryStorage());
    const a = store.saveProfile({ name: 'A', fuelType: 'type1', tankCapacity: 10, initialKm: 0 });
    const b = store.saveProfile({ name: 'B', fuelType: 'type3', tankCapacity: 15, initialKm: 5000 });
    store.saveOdometer({ profileId: a.id, date: '2026-01-01', km: 10 });
    store.saveOdometer({ profileId: b.id, date: '2026-01-01', km: 5010 });
    store.saveFuel({ profileId: a.id, date: '2026-01-01', gallons: 5, totalPaid: 20 });
    store.saveFuel({ profileId: b.id, date: '2026-01-01', gallons: 8, totalPaid: 40 });
    store.saveMaintenance({ profileId: a.id, date: '2026-01-01', time: '08:00', km: 10, type: 'oil', durationKm: 5000, alertEnabled: true });
    store.saveMaintenance({ profileId: b.id, date: '2026-01-01', time: '08:00', km: 5010, type: 'brakes', durationKm: 10000, alertEnabled: true });

    store.deleteProfile(a.id);
    assert.equal(store.profiles().length, 1);
    assert.equal(store.activeProfileId, b.id);
    assert.equal(store.odometer().length, 1);
    assert.equal(store.fuelLogs().length, 1);
    assert.equal(store.maintenance().length, 1);
    assert.equal(store.odometer()[0].profileId, b.id);
    assert.equal(store.maintenance()[0].profileId, b.id);
});

test('updating an entry keeps its id and createdAt', () => {
    const store = new FuelStore(new MemoryStorage());
    const p = store.saveProfile({ name: 'Auto', fuelType: 'type1', tankCapacity: 10, initialKm: 0 });
    const saved = store.saveOdometer({ profileId: p.id, date: '2026-01-01', time: '10:00', km: 100 });
    store.saveOdometer({ ...saved, km: 150, notes: 'corregido' });
    const list = store.odometer();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, saved.id);
    assert.equal(list[0].createdAt, saved.createdAt);
    assert.equal(list[0].km, 150);
});

test('DTC, ECU and trip history is stored per vehicle and deleted with it', () => {
    const store = new FuelStore(new MemoryStorage());
    const a = store.saveProfile({ name: 'A', fuelType: 'type1', tankCapacity: 10, initialKm: 0 });
    const b = store.saveProfile({ name: 'B', fuelType: 'type1', tankCapacity: 10, initialKm: 0 });

    const code = { code: 'P0301', detail: '01', present: true, milOn: true, info: { description: 'Misfire' } };
    store.saveDtc({ profileId: a.id, createdAt: 1000, source: 'SIM', dtcs: [code], errors: [] });
    store.saveDtc({ profileId: b.id, createdAt: 2000, dtcs: [], errors: [] });
    assert.equal(store.dtcLogs(a.id).length, 1);
    assert.equal(store.dtcLogs(b.id).length, 1);
    assert.equal(store.dtcLogs(a.id)[0].dtcs[0].description, 'Misfire');
    assert.equal(store.dtcLogs(a.id)[0].dtcs[0].code, 'P0301');

    store.saveEcu({ profileId: a.id, createdAt: 1000, profile: { name: 'KWP', vehicle: 'Auto' }, entries: [{ name: 'VIN', text: 'ABC', hex: '414243' }] });
    assert.equal(store.ecuLogs(a.id)[0].entries[0].text, 'ABC');
    assert.equal(store.ecuLogs(b.id).length, 0);

    store.saveTripLink(a.id, 'trip-a');
    store.saveTripLink(b.id, 'trip-b');
    assert.deepEqual(store.tripLinks(a.id).map(l => l.tripId), ['trip-a']);

    store.deleteProfile(a.id);
    assert.equal(store.dtcLogs(a.id).length, 0);
    assert.equal(store.ecuLogs(a.id).length, 0);
    assert.equal(store.tripLinks(a.id).length, 0);
    assert.equal(store.dtcLogs(b.id).length, 1);
    assert.equal(new FuelStore(store.storage).tripLinks(b.id)[0].tripId, 'trip-b');
});

test('editing a profile keeps the initial odometer immutable', () => {
    const store = new FuelStore(new MemoryStorage());
    const original = store.saveProfile({
        name: 'Auto', fuelType: 'type1', tankCapacity: 10, initialKm: 1234, notes: 'original',
    });
    const edited = store.saveProfile({
        ...original, name: 'Auto editado', tankCapacity: 12, initialKm: 9999, notes: 'actualizado',
    });
    assert.equal(edited.id, original.id);
    assert.equal(edited.createdAt, original.createdAt);
    assert.equal(edited.initialKm, 1234);
    assert.equal(edited.name, 'Auto editado');
    assert.equal(edited.tankCapacity, 12);
    assert.equal(store.profile(original.id).initialKm, 1234);
    assert.equal(new FuelStore(store.storage).profile(original.id).initialKm, 1234);
});

test('FuelStore saves, updates and deletes maintenance records per vehicle', () => {
    const store = new FuelStore(new MemoryStorage());
    const p = store.saveProfile({ name: 'Auto', fuelType: 'type1', tankCapacity: 10, initialKm: 0 });
    const saved = store.saveMaintenance({
        profileId: p.id, date: '2026-01-01', time: '08:00', km: 1000,
        type: 'oil', durationKm: 5000, alertEnabled: true, notes: 'sintético',
    });
    assert.equal(saved.type, 'oil');
    assert.equal(saved.durationKm, 5000);
    assert.equal(saved.alertEnabled, true);
    assert.equal(store.maintenance(p.id).length, 1);

    store.saveMaintenance({ ...saved, km: 1200, notes: 'corregido' });
    const list = store.maintenance(p.id);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, saved.id);
    assert.equal(list[0].km, 1200);
    assert.equal(list[0].notes, 'corregido');

    assert.throws(() => store.saveMaintenance({
        profileId: p.id, date: '2026-01-02', time: '08:00', km: 2000,
        type: 'oil', durationKm: null, alertEnabled: true,
    }));

    store.deleteMaintenance(saved.id);
    assert.equal(store.maintenance(p.id).length, 0);
    assert.equal(new FuelStore(store.storage).maintenance(p.id).length, 0);
});

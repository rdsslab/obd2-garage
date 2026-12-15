import test from 'node:test';
import assert from 'node:assert/strict';
import { FuelStore, FUEL_KEY, FUEL_BACKUP_KEY, STATE_VERSION } from '../src/fuel-store.js';
import { fuelMetrics } from '../src/fuel-model.js';
import { DEFAULT_SETTINGS } from '../src/units.js';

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

test('refuels store the fullTank flag and legacy levels map to it', () => {
    const store = new FuelStore(new MemoryStorage());
    const p = store.saveProfile({ name: 'A', fuelType: 'gasoline', tankCapacity: 10, initialKm: 0 });

    const full = store.saveFuel({ profileId: p.id, date: '2026-01-01', time: '08:00', km: 1000, gallons: 10, totalPaid: 50, fullTank: true });
    assert.equal(full.fullTank, true);
    assert.equal(full.levelAfter, 100);

    const partial = store.saveFuel({ profileId: p.id, date: '2026-01-02', time: '08:00', km: 1200, gallons: 6, totalPaid: 30, fullTank: false });
    assert.equal(partial.fullTank, false);

    // Registro antiguo (solo levelAfter): 100 % cuenta como lleno, menos no.
    const legacy = store.saveFuel({ profileId: p.id, date: '2026-01-03', time: '08:00', km: 1400, gallons: 8, totalPaid: 40, levelAfter: 100 });
    assert.equal(legacy.fullTank, true);
    const legacyPartial = store.saveFuel({ profileId: p.id, date: '2026-01-04', time: '08:00', km: 1600, gallons: 5, totalPaid: 25, levelAfter: 40 });
    assert.equal(legacyPartial.fullTank, false);
    // Sin ninguna pista (formato muy viejo) se asume lleno, como el formulario viejo.
    const ancient = store.saveFuel({ profileId: p.id, date: '2026-01-05', time: '08:00', km: 1800, gallons: 9, totalPaid: 45 });
    assert.equal(ancient.fullTank, true);
});

test('a refuel can be saved without odometer and it persists as "no data", not 0', () => {
    const store = new FuelStore(new MemoryStorage());
    const p = store.saveProfile({ name: 'A', fuelType: 'gasoline', tankCapacity: 10, initialKm: 0 });

    const saved = store.saveFuel({ profileId: p.id, date: '2026-01-01', time: '08:00', gallons: 8, totalPaid: 40 });
    assert.equal(saved.km, null);

    // Un 0 escrito tampoco es una lectura real: se normaliza a «sin dato».
    const zero = store.saveFuel({ profileId: p.id, date: '2026-01-02', time: '08:00', km: 0, gallons: 8, totalPaid: 40 });
    assert.equal(zero.km, null);

    // Y sobrevive a la recarga desde almacenamiento.
    const reloaded = new FuelStore(store.storage);
    const logs = reloaded.fuelLogs(p.id);
    assert.equal(logs[0].km, null);
    assert.equal(logs[1].km, null);

    // Las métricas siguen funcionando: la entrada sin km no rompe el tramo.
    const withKm = store.saveFuel({ profileId: p.id, date: '2026-01-03', time: '08:00', km: 1500, gallons: 10, totalPaid: 50, fullTank: true });
    assert.equal(withKm.km, 1500);
    const first = store.saveFuel({ profileId: p.id, date: '2026-01-01', time: '07:00', km: 1000, gallons: 10, totalPaid: 50, fullTank: true });
    assert.equal(first.km, 1000);
    const m = fuelMetrics(store.fuelLogs(p.id));
    assert.equal(m.segments[0].gallons, 26);   // 8 + 8 + 10 del camino
    assert.equal(m.segments[0].distanceKm, 500);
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

test('v2 defaults, unit settings, editable catalogs and expenses persist', () => {
    const storage = new MemoryStorage();
    const store = new FuelStore(storage);

    assert.deepEqual(store.settings, DEFAULT_SETTINGS);
    store.setSettings({ currency: 'eur', distanceUnit: 'mi', volumeUnit: 'l', consumptionUnit: 'l_100km' });
    assert.deepEqual(store.settings, {
        currency: 'EUR', distanceUnit: 'mi', volumeUnit: 'l', consumptionUnit: 'l_100km',
    });

    const customFuel = store.saveFuelType({ name: 'Hidrógeno' });
    assert.equal(customFuel.code, 'hidrogeno');
    assert.equal(store.fuelType('hidrogeno').name, 'Hidrógeno');
    const renamedFuel = store.saveFuelType({ code: 'gasoline', name: 'Nafta', customName: true });
    assert.equal(renamedFuel.customName, true);
    assert.equal(renamedFuel.name, 'Nafta');
    store.setFuelTypeActive('diesel', false);
    assert.equal(store.fuelTypes().find(x => x.code === 'diesel').active, false);
    assert.equal(store.fuelTypes({ includeInactive: false }).some(x => x.code === 'diesel'), false);

    const customMaint = store.saveMaintenanceType({ name: 'Alineación', category: 'routine' });
    assert.equal(customMaint.code, 'alineacion');
    assert.equal(customMaint.category, 'routine');
    const renamedMaint = store.saveMaintenanceType({ code: 'oil', name: 'Aceite 5W-30', category: 'preventive', customName: true });
    assert.equal(renamedMaint.customName, true);

    const p = store.saveProfile({ name: 'Auto', fuelType: 'gasoline', tankCapacity: 10, initialKm: 0 });
    store.saveExpense({
        profileId: p.id, date: '2026-02-01', time: '10:00', amount: 35.5,
        category: 'insurance', vendor: 'Aseguradora', notes: 'mensual',
    });
    assert.equal(store.expenses(p.id).length, 1);
    assert.equal(store.expenses(p.id)[0].category, 'insurance');
    assert.equal(store.expenses(p.id)[0].amount, 35.5);

    const maint = store.saveMaintenance({
        profileId: p.id, date: '2026-02-02', time: '09:00', km: 1000, type: 'alineacion',
        intervalMonths: 6, laborCost: 20, partsCost: 5, alertEnabled: true,
    });
    assert.equal(maint.intervalMonths, 6);
    assert.equal(maint.totalCost, 25);

    store.deleteExpense(store.expenses(p.id)[0].id);
    assert.equal(store.expenses(p.id).length, 0);

    const reloaded = new FuelStore(storage);
    assert.deepEqual(reloaded.settings, store.settings);
    assert.equal(reloaded.fuelType('hidrogeno').name, 'Hidrógeno');
    assert.equal(reloaded.fuelType('gasoline').name, 'Nafta');
    assert.equal(reloaded.fuelType('gasoline').customName, true);
    assert.equal(reloaded.maintenanceType('alineacion').category, 'routine');
    assert.equal(reloaded.maintenanceType('oil').name, 'Aceite 5W-30');
    assert.equal(reloaded.maintenanceType('oil').customName, true);
    assert.equal(reloaded.maintenance(p.id)[0].intervalMonths, 6);
});

test('a v1 document is migrated to v2 and the original is backed up once', () => {
    const storage = new MemoryStorage();
    const v1 = {
        currency: 'COP',
        activeProfileId: 'p1',
        profiles: [{ id: 'p1', name: 'Viejo', fuelType: 'type2', tankCapacity: 10, initialKm: 100 }],
        odometer: [{ id: 'o1', profileId: 'p1', date: '2026-01-01', km: 100 }],
        fuel: [{ id: 'f1', profileId: 'p1', date: '2026-01-02', gallons: 5, totalPaid: 20, fuelType: 'type2' }],
        maintenance: [{ id: 'm1', profileId: 'p1', date: '2026-01-03', km: 100, type: 'oil', durationKm: 5000, alertEnabled: true }],
        dtc: [], ecu: [], trips: [],
    };
    storage.setItem(FUEL_KEY, JSON.stringify(v1));

    const store = new FuelStore(storage);
    const state = store.read();
    assert.equal(state.version, STATE_VERSION);
    assert.equal(state.settings.currency, 'COP');
    assert.equal(store.profile('p1').fuelType, 'gasoline');
    assert.equal(store.fuelLogs('p1')[0].fuelType, 'gasoline');
    assert.deepEqual(store.expenses(), []);
    assert.ok(store.fuelTypes().length > 0 && store.maintenanceTypes().length > 0);
    assert.equal(storage.getItem(FUEL_BACKUP_KEY), JSON.stringify(v1));

    // Una segunda lectura no pisa la copia original.
    const before = storage.getItem(FUEL_BACKUP_KEY);
    store.read();
    assert.equal(storage.getItem(FUEL_BACKUP_KEY), before);
    assert.equal(new FuelStore(storage).settings.currency, 'COP');
});

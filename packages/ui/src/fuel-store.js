/**
 * Perfiles de vehículo, odómetro y tanqueos en el almacenamiento local.
 *
 * Son registros pequeños y poco frecuentes, así que se guarda un único
 * documento JSON en localStorage (con fallback en memoria si el navegador lo
 * bloquea). El mismo código sirve al servidor, la PWA y el panel ESP32 porque
 * todos cargan la UI compartida en el dispositivo del usuario.
 */
import { entryTimestamp, FUEL_TYPES } from './fuel-model.js';

export const FUEL_KEY = 'obd.fuel.v1';

export function emptyFuelState() {
    return {
        version: 1, currency: 'USD', activeProfileId: null,
        profiles: [], odometer: [], fuel: [], dtc: [], ecu: [], trips: [], maintenance: [],
    };
}

const clone = (value) => JSON.parse(JSON.stringify(value));

export function newId(prefix = 'f') {
    try {
        if (globalThis.crypto?.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
    } catch { /* ignore */ }
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const normalizeProfile = (p = {}) => ({
    id: String(p.id || newId('veh')),
    name: String(p.name || '').trim(),
    fuelType: FUEL_TYPES.includes(p.fuelType) ? p.fuelType : 'type1',
    tankCapacity: Number(p.tankCapacity) || 0,
    initialKm: Number(p.initialKm) || 0,
    brand: String(p.brand || ''),
    model: String(p.model || ''),
    year: String(p.year || ''),
    plate: String(p.plate || ''),
    notes: String(p.notes || ''),
    createdAt: Number(p.createdAt) || Date.now(),
});

const normalizeEntry = (e = {}) => ({
    id: String(e.id || newId('log')),
    profileId: String(e.profileId || ''),
    date: String(e.date || ''),
    time: String(e.time || '00:00'),
    km: Number(e.km) || 0,
    notes: String(e.notes || ''),
    createdAt: Number(e.createdAt) || Date.now(),
    updatedAt: Number(e.updatedAt) || Number(e.createdAt) || Date.now(),
});

const normalizeFuel = (e = {}) => ({
    ...normalizeEntry(e),
    gallons: Number(e.gallons) || 0,
    totalPaid: Number(e.totalPaid) || 0,
    pricePerGallon: Number(e.pricePerGallon) || 0,
    fuelType: FUEL_TYPES.includes(e.fuelType) ? e.fuelType : 'type1',
    levelAfter: Number.isFinite(Number(e.levelAfter)) ? Number(e.levelAfter) : 100,
});

/** Lectura de DTCs: se guarda un resumen compacto por cada lectura. */
const normalizeDtc = (e = {}) => ({
    id: String(e.id || newId('dtc')),
    profileId: String(e.profileId || ''),
    createdAt: Number(e.createdAt) || Date.now(),
    source: String(e.source || ''),
    errors: Array.isArray(e.errors) ? e.errors.map(x => String(x).slice(0, 200)).slice(0, 20) : [],
    dtcs: (Array.isArray(e.dtcs) ? e.dtcs : []).slice(0, 100).map(d => ({
        code: String(d?.code || ''),
        detail: String(d?.detail || ''),
        present: !!d?.present,
        milOn: !!d?.milOn,
        description: String(d?.info?.description || d?.description || ''),
    })),
});

/** Identificación ECU (servicio 1A): se conserva la última lectura por vehículo. */
const normalizeEcu = (e = {}) => ({
    id: String(e.id || newId('ecu')),
    profileId: String(e.profileId || ''),
    createdAt: Number(e.createdAt) || Date.now(),
    profile: e.profile ? { name: String(e.profile.name || ''), vehicle: String(e.profile.vehicle || '') } : null,
    entries: (Array.isArray(e.entries) ? e.entries : []).slice(0, 200).map(x => ({
        name: String(x?.name || ''), id: String(x?.id || ''), text: String(x?.text || ''),
        hex: String(x?.hex || ''), empty: !!x?.empty,
    })),
});

/** Enlace entre una grabación (local o del servidor) y el vehículo activo. */
const normalizeTripLink = (e = {}) => ({
    id: String(e.id || newId('lnk')),
    profileId: String(e.profileId || ''),
    tripId: String(e.tripId || ''),
    createdAt: Number(e.createdAt) || Date.now(),
});

export const MAINTENANCE_TYPES = [
    'oil', 'oil_filter', 'air_filter', 'fuel_filter', 'spark_plugs', 'brakes',
    'brake_fluid', 'coolant', 'battery', 'tires', 'transmission', 'timing_belt',
    'inspection', 'other',
];

/** Mantenimiento del vehículo: tipo, km, intervalo y aviso por kilometraje. */
const normalizeMaintenance = (e = {}) => {
    const durationKm = Number(e.durationKm);
    return {
        ...normalizeEntry(e),
        type: MAINTENANCE_TYPES.includes(e.type) ? e.type : 'other',
        durationKm: Number.isFinite(durationKm) && durationKm > 0 ? Math.round(durationKm) : null,
        alertEnabled: !!e.alertEnabled,
    };
};

function sanitize(input) {
    const base = emptyFuelState();
    const raw = input && typeof input === 'object' ? input : {};
    return {
        ...base,
        currency: String(raw.currency || base.currency).trim().slice(0, 12) || base.currency,
        activeProfileId: raw.activeProfileId ? String(raw.activeProfileId) : null,
        profiles: (Array.isArray(raw.profiles) ? raw.profiles : []).map(normalizeProfile),
        odometer: (Array.isArray(raw.odometer) ? raw.odometer : []).map(normalizeEntry),
        fuel: (Array.isArray(raw.fuel) ? raw.fuel : []).map(normalizeFuel),
        dtc: (Array.isArray(raw.dtc) ? raw.dtc : []).map(normalizeDtc),
        ecu: (Array.isArray(raw.ecu) ? raw.ecu : []).map(normalizeEcu),
        trips: (Array.isArray(raw.trips) ? raw.trips : []).map(normalizeTripLink),
        maintenance: (Array.isArray(raw.maintenance) ? raw.maintenance : []).map(normalizeMaintenance),
    };
}

const byDateDesc = (a, b) => (entryTimestamp(b) - entryTimestamp(a)) || (b.createdAt - a.createdAt);

export class FuelStore {
    /** `storage` is injectable so the model can be tested without a browser. */
    constructor(storage = globalThis.localStorage ?? null) {
        this.storage = storage;
        this.memory = null;
    }

    read() {
        let raw = null;
        try { raw = this.storage?.getItem(FUEL_KEY) ?? null; } catch { /* blocked */ }
        if (raw != null) this.memory = raw;
        else if (this.memory != null) raw = this.memory;
        try { return sanitize(raw ? JSON.parse(raw) : null); }
        catch { return emptyFuelState(); }
    }

    write(state) {
        const clean = sanitize(state);
        this.memory = JSON.stringify(clean);
        try { this.storage?.setItem(FUEL_KEY, this.memory); } catch { /* keep in memory */ }
        return clean;
    }

    update(fn) {
        const state = this.read();
        const result = fn(state);
        this.write(state);
        return result;
    }

    get currency() { return this.read().currency; }
    setCurrency(currency) {
        const value = String(currency || '').trim().slice(0, 12);
        if (value) this.update(s => { s.currency = value; });
        return this.currency;
    }

    get activeProfileId() { return this.read().activeProfileId; }
    setActiveProfile(id) {
        this.update(s => {
            s.activeProfileId = s.profiles.some(p => p.id === id) ? id : null;
        });
        return this.activeProfileId;
    }

    profiles() {
        return this.read().profiles.sort((a, b) => a.name.localeCompare(b.name));
    }

    profile(id) {
        return this.read().profiles.find(p => p.id === id) || null;
    }

    saveProfile(profile) {
        // El kilometraje inicial es fijo: al editar se conserva el valor guardado.
        const existing = this.profile(profile?.id);
        const clean = normalizeProfile({
            ...profile,
            initialKm: existing ? existing.initialKm : profile?.initialKm,
            createdAt: profile?.createdAt || existing?.createdAt || Date.now(),
        });
        if (!clean.name || !(clean.tankCapacity > 0) || !(clean.initialKm >= 0)) {
            throw new Error('Nombre, capacidad del tanque y kilometraje inicial son obligatorios');
        }
        this.update(s => {
            const i = s.profiles.findIndex(p => p.id === clean.id);
            if (i >= 0) s.profiles[i] = clean; else s.profiles.push(clean);
            // Dar de alta un vehículo lo activa; editar no cambia el activo.
            if (i < 0 || !s.activeProfileId) s.activeProfileId = clean.id;
        });
        return clean;
    }

    deleteProfile(id) {
        return this.update(s => {
            s.profiles = s.profiles.filter(p => p.id !== id);
            s.odometer = s.odometer.filter(o => o.profileId !== id);
            s.fuel = s.fuel.filter(f => f.profileId !== id);
            s.dtc = s.dtc.filter(e => e.profileId !== id);
            s.ecu = s.ecu.filter(e => e.profileId !== id);
            s.trips = s.trips.filter(e => e.profileId !== id);
            s.maintenance = (s.maintenance || []).filter(e => e.profileId !== id);
            if (s.activeProfileId === id) s.activeProfileId = s.profiles[0]?.id || null;
        });
    }

    odometer(profileId) {
        return this.read().odometer
            .filter(e => !profileId || e.profileId === profileId)
            .sort(byDateDesc);
    }

    latestOdometer(profileId) {
        return this.odometer(profileId)[0] || null;
    }

    saveOdometer(entry) {
        const clean = normalizeEntry(entry);
        if (!clean.profileId || !(clean.km >= 0) || !clean.date) {
            throw new Error('Vehículo, fecha y kilometraje son obligatorios');
        }
        this.update(s => {
            const i = s.odometer.findIndex(e => e.id === clean.id);
            if (i >= 0) s.odometer[i] = { ...clean, updatedAt: Date.now() };
            else s.odometer.push(clean);
        });
        return clean;
    }

    deleteOdometer(id) {
        return this.update(s => { s.odometer = s.odometer.filter(e => e.id !== id); });
    }

    fuelLogs(profileId) {
        return this.read().fuel
            .filter(e => !profileId || e.profileId === profileId)
            .sort(byDateDesc);
    }

    saveFuel(entry) {
        const clean = normalizeFuel(entry);
        if (!clean.profileId || !(clean.gallons > 0) || !(clean.totalPaid >= 0) || !clean.date) {
            throw new Error('Vehículo, fecha, galones y total pagado son obligatorios');
        }
        this.update(s => {
            const i = s.fuel.findIndex(e => e.id === clean.id);
            if (i >= 0) s.fuel[i] = { ...clean, updatedAt: Date.now() };
            else s.fuel.push(clean);
        });
        return clean;
    }

    deleteFuel(id) {
        return this.update(s => { s.fuel = s.fuel.filter(e => e.id !== id); });
    }

    // ── Historial de diagnóstico y grabaciones por vehículo ────
    dtcLogs(profileId) {
        return this.read().dtc
            .filter(e => !profileId || e.profileId === profileId)
            .sort((a, b) => b.createdAt - a.createdAt);
    }

    saveDtc(entry) {
        if (!entry?.profileId || !Array.isArray(entry.dtcs)) return null;
        const clean = normalizeDtc(entry);
        this.update(s => {
            s.dtc.push(clean);
            const mine = s.dtc.filter(e => e.profileId === clean.profileId)
                .sort((a, b) => b.createdAt - a.createdAt);
            for (const old of mine.slice(200)) s.dtc = s.dtc.filter(e => e.id !== old.id);
        });
        return clean;
    }

    ecuLogs(profileId) {
        return this.read().ecu
            .filter(e => !profileId || e.profileId === profileId)
            .sort((a, b) => b.createdAt - a.createdAt);
    }

    saveEcu(entry) {
        if (!entry?.profileId || !Array.isArray(entry.entries)) return null;
        const clean = normalizeEcu(entry);
        this.update(s => {
            s.ecu.push(clean);
            const mine = s.ecu.filter(e => e.profileId === clean.profileId)
                .sort((a, b) => b.createdAt - a.createdAt);
            for (const old of mine.slice(50)) s.ecu = s.ecu.filter(e => e.id !== old.id);
        });
        return clean;
    }

    tripLinks(profileId) {
        return this.read().trips
            .filter(e => !profileId || e.profileId === profileId)
            .sort((a, b) => b.createdAt - a.createdAt);
    }

    saveTripLink(profileId, tripId) {
        if (!profileId || !tripId) return null;
        const clean = normalizeTripLink({ profileId, tripId });
        this.update(s => {
            s.trips.push(clean);
            if (s.trips.length > 500) s.trips = s.trips.slice(-500);
        });
        return clean;
    }

    // ── Mantenimiento por vehículo ─────────────────────────────
    maintenance(profileId) {
        return (this.read().maintenance || [])
            .filter(e => !profileId || e.profileId === profileId)
            .sort(byDateDesc);
    }

    saveMaintenance(entry) {
        const clean = normalizeMaintenance(entry);
        if (!clean.profileId || !(clean.km >= 0) || !clean.date) {
            throw new Error('Vehículo, fecha y kilometraje son obligatorios');
        }
        if (clean.alertEnabled && !(clean.durationKm > 0)) {
            throw new Error('Indica cuántos km dura este mantenimiento para activar el aviso');
        }
        this.update(s => {
            s.maintenance = Array.isArray(s.maintenance) ? s.maintenance : [];
            const i = s.maintenance.findIndex(e => e.id === clean.id);
            if (i >= 0) s.maintenance[i] = { ...clean, updatedAt: Date.now() };
            else s.maintenance.push(clean);
        });
        return clean;
    }

    deleteMaintenance(id) {
        return this.update(s => { s.maintenance = (s.maintenance || []).filter(e => e.id !== id); });
    }
}

export { clone };

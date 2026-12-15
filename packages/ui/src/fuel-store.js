/**
 * Perfiles de vehículo, odómetro, tanqueos, gastos y mantenimiento en el
 * almacenamiento local.
 *
 * Son registros pequeños y poco frecuentes, así que se guarda un único
 * documento JSON en localStorage (con fallback en memoria si el navegador lo
 * bloquea). El mismo código sirve al servidor, la PWA y el panel ESP32 porque
 * todos cargan la UI compartida en el dispositivo del usuario.
 *
 * Desde la versión 2 el documento incluye ajustes de unidades y catálogos
 * editables. La migración desde la versión 1 se hace al leer y deja una copia
 * del documento original en `obd.fuel.v1.pre-v2` antes de reescribirlo.
 */
import { entryTimestamp, round, toNumber } from './fuel-model.js';
import { DEFAULT_SETTINGS, normalizeSettings } from './units.js';

export const FUEL_KEY = 'obd.fuel.v1';
export const FUEL_BACKUP_KEY = 'obd.fuel.v1.pre-v2';
export const STATE_VERSION = 2;

const clone = (value) => JSON.parse(JSON.stringify(value));
const text = (value, max = 120) => String(value ?? '').trim().slice(0, max);
const moneyOrNull = (value) => {
    const n = toNumber(value);
    return n == null || n < 0 ? null : round(n, 2);
};

/** Códigos antiguos de la app (type1/type2/type3) → combustible del catálogo. */
export const LEGACY_FUEL_CODES = { type1: 'gasoline', type2: 'gasoline', type3: 'gasoline' };

const slug = (value) => String(value || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

export const DEFAULT_FUEL_TYPES = [
    { code: 'gasoline', name: 'Gasolina', active: true, sort: 0 },
    { code: 'diesel', name: 'Diésel', active: true, sort: 1 },
    { code: 'glp', name: 'GLP', active: true, sort: 2 },
    { code: 'gnv', name: 'GNV', active: true, sort: 3 },
    { code: 'electric', name: 'Eléctrico', active: true, sort: 4 },
    { code: 'hybrid', name: 'Híbrido', active: true, sort: 5 },
    { code: 'e85', name: 'E85', active: true, sort: 6 },
];

export const DEFAULT_MAINTENANCE_TYPES = [
    { code: 'oil', name: 'Cambio de aceite de motor', category: 'preventive', active: true, sort: 0 },
    { code: 'oil_filter', name: 'Filtro de aceite', category: 'preventive', active: true, sort: 1 },
    { code: 'air_filter', name: 'Filtro de aire', category: 'preventive', active: true, sort: 2 },
    { code: 'fuel_filter', name: 'Filtro de combustible', category: 'preventive', active: true, sort: 3 },
    { code: 'spark_plugs', name: 'Bujías', category: 'preventive', active: true, sort: 4 },
    { code: 'brakes', name: 'Frenos / pastillas', category: 'corrective', active: true, sort: 5 },
    { code: 'brake_fluid', name: 'Líquido de frenos', category: 'preventive', active: true, sort: 6 },
    { code: 'coolant', name: 'Refrigerante', category: 'preventive', active: true, sort: 7 },
    { code: 'battery', name: 'Batería', category: 'corrective', active: true, sort: 8 },
    { code: 'tires', name: 'Neumáticos', category: 'preventive', active: true, sort: 9 },
    { code: 'transmission', name: 'Transmisión / aceite', category: 'preventive', active: true, sort: 10 },
    { code: 'timing_belt', name: 'Correa/cadena de distribución', category: 'preventive', active: true, sort: 11 },
    { code: 'inspection', name: 'Inspección general', category: 'routine', active: true, sort: 12 },
    { code: 'other', name: 'Otros', category: 'routine', active: true, sort: 13 },
];

/** Lista de códigos por compatibilidad con llamadas antiguas. */
export const MAINTENANCE_TYPES = DEFAULT_MAINTENANCE_TYPES.map(x => x.code);

export const LEGACY_FUEL_TYPES = ['type1', 'type2', 'type3'];

/** Gastos que no son combustible ni mantenimiento. */
export const EXPENSE_CATEGORIES = [
    'insurance', 'tax', 'parking', 'tolls', 'wash', 'repairs', 'accessories', 'other',
];

export function emptyFuelState() {
    return {
        version: STATE_VERSION,
        currency: DEFAULT_SETTINGS.currency,
        settings: clone(DEFAULT_SETTINGS),
        activeProfileId: null,
        profiles: [], odometer: [], fuel: [], expenses: [], dtc: [], ecu: [], trips: [], maintenance: [], anomalies: [],
        catalogs: {
            fuelTypes: clone(DEFAULT_FUEL_TYPES),
            maintenanceTypes: clone(DEFAULT_MAINTENANCE_TYPES),
        },
    };
}

export function newId(prefix = 'f') {
    try {
        if (globalThis.crypto?.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
    } catch { /* ignore */ }
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeFuelCode(value) {
    const code = String(value || '').trim().toLowerCase();
    return LEGACY_FUEL_CODES[code] || code || 'gasoline';
}

function normalizeFuelTypes(list) {
    const source = Array.isArray(list) && list.length ? list : DEFAULT_FUEL_TYPES;
    const seen = new Set();
    return source.map((item, i) => {
        const code = text(item?.code, 40) || slug(item?.name) || `fuel_${i}`;
        return {
            code,
            name: text(item?.name, 60) || code,
            active: item?.active !== false,
            customName: !!item?.customName,
            sort: Number.isFinite(Number(item?.sort)) ? Number(item.sort) : i,
        };
    }).filter(item => item.code && !seen.has(item.code) && seen.add(item.code))
        .sort((a, b) => a.sort - b.sort);
}

function normalizeMaintenanceTypes(list) {
    const allowed = new Set(['preventive', 'corrective', 'routine']);
    const source = Array.isArray(list) && list.length ? list : DEFAULT_MAINTENANCE_TYPES;
    const seen = new Set();
    return source.map((item, i) => {
        const code = text(item?.code, 40) || slug(item?.name) || `maint_${i}`;
        return {
            code,
            name: text(item?.name, 60) || code,
            category: allowed.has(item?.category) ? item.category : 'preventive',
            active: item?.active !== false,
            customName: !!item?.customName,
            sort: Number.isFinite(Number(item?.sort)) ? Number(item.sort) : i,
        };
    }).filter(item => item.code && !seen.has(item.code) && seen.add(item.code))
        .sort((a, b) => a.sort - b.sort);
}

const normalizeProfile = (p = {}, fuelTypes = DEFAULT_FUEL_TYPES) => {
    const activeCodes = new Set(fuelTypes.filter(x => x.active).map(x => x.code));
    let fuelType = normalizeFuelCode(p.fuelType);
    if (!activeCodes.has(fuelType)) fuelType = fuelTypes.find(x => x.active)?.code || 'gasoline';
    return {
        id: String(p.id || newId('veh')),
        name: text(p.name, 60),
        fuelType,
        tankCapacity: Number(p.tankCapacity) || 0,
        initialKm: Number(p.initialKm) || 0,
        brand: text(p.brand, 60),
        model: text(p.model, 60),
        year: text(p.year, 8),
        plate: text(p.plate, 20),
        notes: text(p.notes, 160),
        createdAt: Number(p.createdAt) || Date.now(),
    };
};

const normalizeEntry = (e = {}) => ({
    id: String(e.id || newId('log')),
    profileId: String(e.profileId || ''),
    date: String(e.date || ''),
    time: String(e.time || '00:00'),
    km: Number(e.km) || 0,
    notes: text(e.notes, 240),
    createdAt: Number(e.createdAt) || Date.now(),
    updatedAt: Number(e.updatedAt) || Number(e.createdAt) || Date.now(),
});

const normalizeFuel = (e = {}) => {
    const gallons = toNumber(e.gallons) ?? (toNumber(e.volumeMl) != null ? Number(e.volumeMl) / 3785.411784 : 0);
    // «Tanque lleno» viene del formulario nuevo (check). Los registros
    // antiguos no lo traen: se infiere del nivel guardado (>= 100 % era el
    // valor por defecto del formulario viejo y cuenta como lleno).
    const legacyLevel = Number.isFinite(Number(e.levelAfter)) ? Number(e.levelAfter) : null;
    const fullTank = typeof e.fullTank === 'boolean' ? e.fullTank : (legacyLevel == null ? true : legacyLevel >= 100);
    return {
        ...normalizeEntry(e),
        // Un tanqueo puede guardarse sin kilometraje (facturas viejas): se
        // conserva como «sin dato», nunca como 0, para que ningún filtro lo
        // confunda con una lectura real de 0 km.
        km: e.km == null || e.km === '' || !(Number(e.km) > 0) ? null : Number(e.km),
        gallons: Number(gallons) || 0,
        volumeMl: Number(e.volumeMl) || Number(gallons) * 3785.411784,
        totalPaid: Number(e.totalPaid) || 0,
        pricePerGallon: Number(e.pricePerGallon) || 0,
        fuelType: normalizeFuelCode(e.fuelType),
        fullTank,
        // Conservado por compatibilidad con datos y exportaciones antiguas.
        levelAfter: fullTank ? 100 : (legacyLevel ?? 100),
    };
};

const normalizeExpense = (e = {}) => ({
    ...normalizeEntry(e),
    category: EXPENSE_CATEGORIES.includes(e.category) ? e.category : 'other',
    amount: Number(e.amount) || 0,
    vendor: text(e.vendor, 60),
});

/** Lectura de DTCs: se guarda un resumen compacto por cada lectura. */
const normalizeDtc = (e = {}) => ({
    id: String(e.id || newId('dtc')),
    profileId: String(e.profileId || ''),
    createdAt: Number(e.createdAt) || Date.now(),
    source: String(e.source || ''),
    cleared: e.cleared === true,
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

/** Anomalía detectada mientras se conduce (disparadores de la fase 2). */
const normalizeAnomaly = (e = {}) => ({
    id: String(e.id || newId('anom')),
    profileId: String(e.profileId || ''),
    rule: text(e.rule, 40) || 'other',
    severity: ['info', 'warning', 'high', 'critical'].includes(e.severity) ? e.severity : 'warning',
    message: text(e.message, 240),
    value: e.value == null || e.value === '' ? null
        : (Number.isFinite(Number(e.value)) ? Number(e.value) : text(e.value, 40)),
    createdAt: Number(e.createdAt) || Date.now(),
});

/** Enlace entre una grabación (local o del servidor) y el vehículo activo. */
const normalizeTripLink = (e = {}) => ({
    id: String(e.id || newId('lnk')),
    profileId: String(e.profileId || ''),
    tripId: String(e.tripId || ''),
    createdAt: Number(e.createdAt) || Date.now(),
});

/**
 * Mantenimiento del vehículo: tipo, km y/o meses, costos y aviso.
 * `durationKm` se conserva con ese nombre por compatibilidad con los datos y
 * las pruebas existentes.
 */
const normalizeMaintenance = (e = {}) => {
    const durationKm = Number(e.durationKm);
    const intervalMonths = Number(e.intervalMonths);
    const laborCost = moneyOrNull(e.laborCost);
    const partsCost = moneyOrNull(e.partsCost);
    const manualTotal = moneyOrNull(e.totalCost);
    const computedTotal = laborCost != null || partsCost != null
        ? round((laborCost || 0) + (partsCost || 0), 2) : null;
    const partNumber = text(e.partNumber, 60) || text(e.part_number, 60) || null;
    return {
        ...normalizeEntry(e),
        type: text(e.type, 40) || 'other',
        durationKm: Number.isFinite(durationKm) && durationKm > 0 ? Math.round(durationKm) : null,
        intervalMonths: Number.isFinite(intervalMonths) && intervalMonths > 0 ? Math.round(intervalMonths) : null,
        laborCost,
        partsCost,
        totalCost: manualTotal ?? computedTotal,
        alertEnabled: !!e.alertEnabled,
        partNumber,
    };
};

function sanitize(input) {
    const base = emptyFuelState();
    const raw = input && typeof input === 'object' ? input : {};
    const settings = normalizeSettings({
        ...DEFAULT_SETTINGS,
        ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}),
        currency: raw.settings?.currency ?? raw.currency ?? DEFAULT_SETTINGS.currency,
    });
    const fuelTypes = normalizeFuelTypes(raw.catalogs?.fuelTypes ?? raw.fuelTypes);
    const maintenanceTypes = normalizeMaintenanceTypes(raw.catalogs?.maintenanceTypes ?? raw.maintenanceTypes);
    return {
        ...base,
        version: STATE_VERSION,
        currency: settings.currency,
        settings,
        activeProfileId: raw.activeProfileId ? String(raw.activeProfileId) : null,
        profiles: (Array.isArray(raw.profiles) ? raw.profiles : []).map(p => normalizeProfile(p, fuelTypes)),
        odometer: (Array.isArray(raw.odometer) ? raw.odometer : []).map(normalizeEntry),
        fuel: (Array.isArray(raw.fuel) ? raw.fuel : []).map(normalizeFuel),
        expenses: (Array.isArray(raw.expenses) ? raw.expenses : []).map(normalizeExpense),
        dtc: (Array.isArray(raw.dtc) ? raw.dtc : []).map(normalizeDtc),
        ecu: (Array.isArray(raw.ecu) ? raw.ecu : []).map(normalizeEcu),
        trips: (Array.isArray(raw.trips) ? raw.trips : []).map(normalizeTripLink),
        maintenance: (Array.isArray(raw.maintenance) ? raw.maintenance : []).map(normalizeMaintenance),
        anomalies: (Array.isArray(raw.anomalies) ? raw.anomalies : []).map(normalizeAnomaly),
        catalogs: { fuelTypes, maintenanceTypes },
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
        if (raw == null) return emptyFuelState();
        try {
            const parsed = JSON.parse(raw);
            const clean = sanitize(parsed);
            const needsMigration = parsed?.version !== STATE_VERSION
                || !parsed?.settings || !parsed?.catalogs
                || !Array.isArray(parsed?.expenses);
            if (needsMigration) {
                // Copia de seguridad única del documento anterior a la v2.
                try {
                    if (!this.storage?.getItem(FUEL_BACKUP_KEY)) this.storage?.setItem(FUEL_BACKUP_KEY, raw);
                } catch { /* blocked */ }
                this.memory = JSON.stringify(clean);
                try { this.storage?.setItem(FUEL_KEY, this.memory); } catch { /* keep in memory */ }
            }
            return clean;
        } catch { return emptyFuelState(); }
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

    // ── Ajustes de unidades y moneda ───────────────────────────
    get settings() { return this.read().settings; }

    setSettings(patch = {}) {
        this.update(s => {
            s.settings = normalizeSettings({ ...s.settings, ...patch });
            s.currency = s.settings.currency;
        });
        return this.settings;
    }

    get currency() { return this.read().currency; }

    setCurrency(currency) {
        const value = text(currency, 8).toUpperCase();
        if (value) this.setSettings({ currency: value });
        return this.currency;
    }

    // ── Catálogos editables ────────────────────────────────────
    fuelTypes({ includeInactive = true } = {}) {
        const list = this.read().catalogs.fuelTypes;
        return (includeInactive ? list : list.filter(x => x.active))
            .slice().sort((a, b) => a.sort - b.sort);
    }

    fuelType(code) {
        const normalized = normalizeFuelCode(code);
        return this.fuelTypes().find(x => x.code === normalized) || null;
    }

    saveFuelType(entry = {}) {
        const name = text(entry.name, 60);
        if (!name) throw new Error('El nombre del combustible es obligatorio');
        const code = text(entry.code, 40) || slug(name) || newId('fuel');
        this.update(s => {
            const list = s.catalogs.fuelTypes;
            const existing = list.find(x => x.code === code);
            if (existing) {
                existing.name = name;
                existing.customName = entry.customName != null ? !!entry.customName : existing.customName;
                if (entry.active != null) existing.active = !!entry.active;
            } else {
                list.push({ code, name, active: entry.active !== false, customName: !!entry.customName, sort: list.length });
            }
        });
        return this.fuelType(code);
    }

    setFuelTypeActive(code, active) {
        this.update(s => {
            const item = s.catalogs.fuelTypes.find(x => x.code === code);
            if (item) item.active = !!active;
        });
    }

    maintenanceTypes({ includeInactive = true } = {}) {
        const list = this.read().catalogs.maintenanceTypes;
        return (includeInactive ? list : list.filter(x => x.active))
            .slice().sort((a, b) => a.sort - b.sort);
    }

    maintenanceType(code) {
        return this.maintenanceTypes().find(x => x.code === code) || null;
    }

    saveMaintenanceType(entry = {}) {
        const name = text(entry.name, 60);
        if (!name) throw new Error('El nombre del mantenimiento es obligatorio');
        const code = text(entry.code, 40) || slug(name) || newId('maint');
        const category = ['preventive', 'corrective', 'routine'].includes(entry.category)
            ? entry.category : 'preventive';
        this.update(s => {
            const list = s.catalogs.maintenanceTypes;
            const existing = list.find(x => x.code === code);
            if (existing) {
                existing.name = name;
                existing.category = category;
                existing.customName = entry.customName != null ? !!entry.customName : existing.customName;
                if (entry.active != null) existing.active = !!entry.active;
            } else {
                list.push({ code, name, category, active: entry.active !== false, customName: !!entry.customName, sort: list.length });
            }
        });
        return this.maintenanceType(code);
    }

    setMaintenanceTypeActive(code, active) {
        this.update(s => {
            const item = s.catalogs.maintenanceTypes.find(x => x.code === code);
            if (item) item.active = !!active;
        });
    }

    // ── Perfiles ──────────────────────────────────────────────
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
        const fuelTypes = this.fuelTypes();
        const clean = normalizeProfile({
            ...profile,
            initialKm: existing ? existing.initialKm : profile?.initialKm,
            createdAt: profile?.createdAt || existing?.createdAt || Date.now(),
        }, fuelTypes);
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
            s.expenses = (s.expenses || []).filter(e => e.profileId !== id);
            s.dtc = s.dtc.filter(e => e.profileId !== id);
            s.ecu = s.ecu.filter(e => e.profileId !== id);
            s.trips = s.trips.filter(e => e.profileId !== id);
            s.maintenance = (s.maintenance || []).filter(e => e.profileId !== id);
            s.anomalies = (s.anomalies || []).filter(e => e.profileId !== id);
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
            throw new Error('Vehículo, fecha, volumen y total pagado son obligatorios');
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

    // ── Gastos distintos del combustible ──────────────────────
    expenses(profileId) {
        return (this.read().expenses || [])
            .filter(e => !profileId || e.profileId === profileId)
            .sort(byDateDesc);
    }

    saveExpense(entry) {
        const clean = normalizeExpense(entry);
        if (!clean.profileId || !clean.date || !(clean.amount >= 0)) {
            throw new Error('Vehículo, fecha e importe son obligatorios');
        }
        this.update(s => {
            s.expenses = Array.isArray(s.expenses) ? s.expenses : [];
            const i = s.expenses.findIndex(e => e.id === clean.id);
            if (i >= 0) s.expenses[i] = { ...clean, updatedAt: Date.now() };
            else s.expenses.push(clean);
        });
        return clean;
    }

    deleteExpense(id) {
        return this.update(s => { s.expenses = (s.expenses || []).filter(e => e.id !== id); });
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

    // ── Anomalías detectadas ───────────────────────────────────
    anomalyLogs(profileId) {
        return (this.read().anomalies || [])
            .filter(e => !profileId || e.profileId === profileId)
            .sort((a, b) => b.createdAt - a.createdAt);
    }

    saveAnomaly(entry) {
        if (!entry?.profileId) return null;
        const clean = normalizeAnomaly(entry);
        this.update(s => {
            s.anomalies = Array.isArray(s.anomalies) ? s.anomalies : [];
            const i = s.anomalies.findIndex(e => e.id === clean.id);
            if (i >= 0) s.anomalies[i] = clean; else s.anomalies.push(clean);
            const mine = s.anomalies.filter(e => e.profileId === clean.profileId)
                .sort((a, b) => b.createdAt - a.createdAt);
            for (const old of mine.slice(500)) s.anomalies = s.anomalies.filter(e => e.id !== old.id);
        });
        return clean;
    }

    deleteAnomaly(id) {
        return this.update(s => { s.anomalies = (s.anomalies || []).filter(e => e.id !== id); });
    }

    /**
     * Retención local: los DTC/anomalías se conservan 12 meses por defecto.
     * Devuelve cuántos registros se borraron de cada tipo.
     */
    pruneOldData({ now = Date.now(), dtcDays = 365, anomalyDays = 365 } = {}) {
        const removed = { dtc: 0, anomalies: 0 };
        const dtcCutoff = now - dtcDays * 86_400_000;
        const anomalyCutoff = now - anomalyDays * 86_400_000;
        this.update(s => {
            const dtc = Array.isArray(s.dtc) ? s.dtc : [];
            const keptDtc = dtc.filter(e => Number(e.createdAt) >= dtcCutoff);
            removed.dtc = dtc.length - keptDtc.length;
            s.dtc = keptDtc;
            const anomalies = Array.isArray(s.anomalies) ? s.anomalies : [];
            const keptAnomalies = anomalies.filter(e => Number(e.createdAt) >= anomalyCutoff);
            removed.anomalies = anomalies.length - keptAnomalies.length;
            s.anomalies = keptAnomalies;
        });
        return removed;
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
        if (clean.alertEnabled && !(clean.durationKm > 0) && !(clean.intervalMonths > 0)) {
            throw new Error('Indica cuántos km o meses dura este mantenimiento para activar el aviso');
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

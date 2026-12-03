/**
 * Importación de los JSON que exporta la app.
 *
 * Acepta dos formatos:
 *  - `obdii-vehicle-export`: el informe de un vehículo (perfil, kilometraje,
 *    tanqueos, gastos, mantenimiento, DTC y ECU).
 *  - `obdii-garage-backup`: el respaldo completo del dispositivo (todos los
 *    vehículos y sus registros).
 *
 * La importación es idempotente: si un registro ya existe (mismo `id`, o la
 * misma fecha/hora/kilometraje en los datos antiguos) se omite en vez de
 * duplicarse. Los vehículos que ya existen se completan con los campos que
 * falten, sin sobrescribir lo que el usuario tenga guardado.
 *
 * Las grabaciones de sensores viven en IndexedDB y no se incluyen en el JSON
 * (solo sus metadatos), así que no se pueden restaurar desde aquí.
 */
import { newId } from './fuel-store.js';

export const VEHICLE_EXPORT_TYPE = 'obdii-vehicle-export';
export const BACKUP_EXPORT_TYPE = 'obdii-garage-backup';

const text = (value, max = 240) => String(value ?? '').trim().slice(0, max);
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);

/** Detecta el tipo de documento sin lanzar; `null` si no se reconoce. */
export function detectImportKind(doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
    if (doc.type === VEHICLE_EXPORT_TYPE) return 'vehicle';
    if (doc.type === BACKUP_EXPORT_TYPE) return 'backup';
    if (Array.isArray(doc.profiles)) return 'backup';
    if (doc.profile && typeof doc.profile === 'object') return 'vehicle';
    return null;
}

/** Parsea el texto de un archivo (tolera el BOM que agrega la descarga). */
export function parseImportText(raw) {
    const source = String(raw ?? '').replace(/^\uFEFF/, '').trim();
    if (!source) throw new Error('El archivo está vacío');
    let doc;
    try { doc = JSON.parse(source); }
    catch { throw new Error('El archivo no es un JSON válido'); }
    if (!detectImportKind(doc)) {
        throw new Error('El archivo no es una exportación de OBD2 Garage');
    }
    return doc;
}

function emptySummary(kind) {
    return {
        kind,
        profiles: 0, mergedProfiles: 0, odometer: 0, fuel: 0, expenses: 0,
        maintenance: 0, dtc: 0, ecu: 0, anomalies: 0, catalogs: 0,
        skipped: 0, recordings: 0,
    };
}

const hasValue = (value) => value !== '' && value != null;

/** Agrega al catálogo solo lo que falte; adopta el nombre propio si lo trae. */
function mergeCatalog(list, incoming, summary) {
    for (const raw of Array.isArray(incoming) ? incoming : []) {
        const code = text(raw?.code, 40);
        if (!code) continue;
        const existing = list.find(x => x.code === code);
        if (!existing) {
            list.push({
                code,
                name: text(raw?.name, 60) || code,
                active: raw?.active !== false,
                customName: !!raw?.customName,
                ...(raw?.category ? { category: raw.category } : {}),
                sort: Number.isFinite(Number(raw?.sort)) ? Number(raw.sort) : list.length,
            });
            summary.catalogs++;
        } else if (raw?.customName && !existing.customName) {
            existing.name = text(raw?.name, 60) || existing.name;
            existing.customName = true;
            summary.catalogs++;
        }
    }
}

/** Firma de contenido para no duplicar registros importados de otras copias. */
function signature(key, entry) {
    const base = [entry.profileId, entry.date, entry.time, entry.km].join('|');
    switch (key) {
        case 'fuel': return `${base}|${num(entry.gallons)}|${num(entry.totalPaid)}`;
        case 'expenses': return `${base}|${num(entry.amount)}|${entry.category}`;
        case 'maintenance': return `${base}|${entry.type}`;
        case 'odometer': return base;
        case 'dtc': return `${entry.profileId}|${entry.createdAt}`;
        case 'ecu': return `${entry.profileId}|${entry.createdAt}`;
        case 'anomalies': return `${entry.profileId}|${entry.createdAt}|${entry.rule}`;
        default: return base;
    }
}

/**
 * Importa un documento ya parseado en `store` (FuelStore).
 * Escribe una sola vez, así que un documento inválido no deja datos a medias.
 */
export function importDocument(store, doc) {
    const kind = detectImportKind(doc);
    if (!kind) throw new Error('El archivo no es una exportación de OBD2 Garage');

    const summary = emptySummary(kind);
    const state = store.read();
    const wasEmpty = state.profiles.length === 0;
    const existingIds = new Set(state.profiles.map(p => p.id));
    const idMap = new Map();
    const profileSource = kind === 'vehicle'
        ? (doc.profile ? [doc.profile] : [])
        : (Array.isArray(doc.profiles) ? doc.profiles : []);

    for (const raw of profileSource) {
        if (!raw || typeof raw !== 'object') { summary.skipped++; continue; }
        const name = text(raw.name, 60);
        if (!name) { summary.skipped++; continue; }
        const oldId = raw.id ? String(raw.id) : '';
        const targetId = oldId || newId('veh');

        if (existingIds.has(targetId)) {
            const existing = state.profiles.find(p => p.id === targetId);
            if (existing) {
                for (const field of ['brand', 'model', 'year', 'plate', 'notes']) {
                    if (!hasValue(existing[field]) && hasValue(raw[field])) existing[field] = raw[field];
                }
                if (!(Number(existing.tankCapacity) > 0) && Number(raw.tankCapacity) > 0) {
                    existing.tankCapacity = Number(raw.tankCapacity);
                }
            }
            if (oldId) idMap.set(oldId, targetId);
            summary.mergedProfiles++;
            continue;
        }

        state.profiles.push({ ...raw, id: targetId, name });
        existingIds.add(targetId);
        if (oldId) idMap.set(oldId, targetId);
        summary.profiles++;
    }

    const remap = (entry) => {
        if (!entry || typeof entry !== 'object') return null;
        const rawProfile = entry.profileId ? String(entry.profileId) : '';
        const profileId = idMap.get(rawProfile) || rawProfile;
        if (!profileId || !existingIds.has(profileId)) return null;
        const id = entry.id ? String(entry.id) : newId('log');
        return { ...entry, id, profileId };
    };

    const mergeCollection = (stateKey, incoming, summaryKey) => {
        const list = Array.isArray(state[stateKey]) ? state[stateKey] : [];
        state[stateKey] = list;
        const ids = new Set(list.map(e => e?.id).filter(Boolean).map(String));
        const signatures = new Set(list.map(e => signature(summaryKey, e)));
        for (const raw of Array.isArray(incoming) ? incoming : []) {
            const entry = remap(raw);
            if (!entry) { summary.skipped++; continue; }
            const sig = signature(summaryKey, entry);
            if (ids.has(entry.id) || signatures.has(sig)) { summary.skipped++; continue; }
            list.push(entry);
            ids.add(entry.id);
            signatures.add(sig);
            summary[summaryKey]++;
        }
    };

    const source = kind === 'vehicle'
        ? {
            odometer: doc.manualKm,
            fuel: doc.refuels,
            expenses: doc.expenses,
            maintenance: doc.maintenance,
            dtc: doc.dtcHistory,
            ecu: doc.ecuHistory,
            anomalies: doc.anomalies,
        }
        : {
            odometer: doc.odometer,
            fuel: doc.fuel,
            expenses: doc.expenses,
            maintenance: doc.maintenance,
            dtc: doc.dtc,
            ecu: doc.ecu,
            anomalies: doc.anomalies,
        };
    mergeCollection('odometer', source.odometer, 'odometer');
    mergeCollection('fuel', source.fuel, 'fuel');
    mergeCollection('expenses', source.expenses, 'expenses');
    mergeCollection('maintenance', source.maintenance, 'maintenance');
    mergeCollection('dtc', source.dtc, 'dtc');
    mergeCollection('ecu', source.ecu, 'ecu');
    mergeCollection('anomalies', source.anomalies, 'anomalies');

    if (kind === 'backup') {
        mergeCatalog(state.catalogs.fuelTypes, doc.catalogs?.fuelTypes ?? doc.fuelTypes, summary);
        mergeCatalog(state.catalogs.maintenanceTypes, doc.catalogs?.maintenanceTypes ?? doc.maintenanceTypes, summary);
        // Un respaldo restaura ajustes solo cuando el dispositivo está vacío.
        if (wasEmpty && doc.settings && typeof doc.settings === 'object') {
            state.settings = { ...state.settings, ...doc.settings };
            state.currency = state.settings.currency || doc.currency || state.currency;
        }
        if (wasEmpty && doc.activeProfileId && existingIds.has(String(doc.activeProfileId))) {
            state.activeProfileId = String(doc.activeProfileId);
        }
    } else {
        mergeCatalog(state.catalogs.fuelTypes, doc.catalogs?.fuelTypes, summary);
        mergeCatalog(state.catalogs.maintenanceTypes, doc.catalogs?.maintenanceTypes, summary);
    }

    if (wasEmpty && state.profiles.length) state.activeProfileId = state.profiles[0].id;
    const ignored = kind === 'vehicle'
        ? (doc.recordings?.local?.length || 0) + (doc.recordings?.server?.length || 0)
        : 0;
    summary.recordings = ignored;
    if (ignored) summary.skipped += ignored;

    store.write(state);
    return summary;
}

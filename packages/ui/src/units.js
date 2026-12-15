/**
 * Unidades de presentación y conversión.
 *
 * El almacenamiento es canónico:
 *  - distancia en kilómetros (km)
 *  - volumen en galones US (la misma unidad histórica de la app)
 *  - consumo interno en km/galón US
 *  - dinero en la moneda configurada
 *
 * La UI y los informes convierten a la unidad elegida por el usuario. Este
 * módulo no toca el DOM ni el almacenamiento: solo matemática y etiquetas, para
 * poder probarlo en Node.
 */

export const KM_PER_MILE = 1.609344;
export const ML_PER_LITER = 1000;
export const ML_PER_GALLON_US = 3785.411784;
export const ML_PER_GALLON_UK = 4546.09;
export const US_GALLONS_PER_UK_GALLON = ML_PER_GALLON_UK / ML_PER_GALLON_US;

export const DISTANCE_UNITS = ['km', 'mi'];
export const VOLUME_UNITS = ['l', 'gal_us', 'gal_uk'];
export const CONSUMPTION_UNITS = ['km_gal_us', 'km_gal_uk', 'km_l', 'mi_l', 'l_100km', 'mpg_us', 'mpg_uk'];
export const CURRENCIES = ['USD', 'EUR', 'COP', 'MXN', 'PEN', 'CLP', 'ARS', 'BRL'];

export const DEFAULT_SETTINGS = {
    currency: 'USD',
    distanceUnit: 'km',
    volumeUnit: 'gal_us',
    consumptionUnit: 'km_l',
};

/**
 * Unidad de consumo derivada de distancia + volumen: es la que se muestra en
 * toda la app (ya no se elige a mano).
 *   km  + gal US → km/gal US      km  + L     → km/L
 *   km  + gal UK → km/gal UK      mi  + L     → mi/L
 *   mi  + gal US → MPG US         mi  + gal UK → MPG UK
 */
export function consumptionUnitFor(distanceUnit, volumeUnit) {
    const d = oneOf(distanceUnit, DISTANCE_UNITS, 'km');
    const v = oneOf(volumeUnit, VOLUME_UNITS, 'gal_us');
    if (d === 'km') return v === 'gal_us' ? 'km_gal_us' : v === 'gal_uk' ? 'km_gal_uk' : 'km_l';
    return v === 'gal_us' ? 'mpg_us' : v === 'gal_uk' ? 'mpg_uk' : 'mi_l';
}

const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const numeric = (value) => {
    if (value === '' || value == null) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
};

/** Normaliza un objeto de ajustes de unidades, sin confiar en el almacenamiento. */
export function normalizeSettings(input = {}) {
    const currency = String(input.currency ?? input.currencyCode ?? DEFAULT_SETTINGS.currency)
        .trim().toUpperCase().slice(0, 8) || DEFAULT_SETTINGS.currency;
    return {
        currency,
        distanceUnit: oneOf(input.distanceUnit, DISTANCE_UNITS, DEFAULT_SETTINGS.distanceUnit),
        volumeUnit: oneOf(input.volumeUnit, VOLUME_UNITS, DEFAULT_SETTINGS.volumeUnit),
        consumptionUnit: oneOf(input.consumptionUnit, CONSUMPTION_UNITS, DEFAULT_SETTINGS.consumptionUnit),
    };
}

// ── Distancia ────────────────────────────────────────────────
export function toKm(value, unit = 'km') {
    const n = numeric(value);
    if (!Number.isFinite(n)) return null;
    return unit === 'mi' ? n * KM_PER_MILE : n;
}

export function fromKm(km, unit = 'km') {
    const n = numeric(km);
    if (!Number.isFinite(n)) return null;
    return unit === 'mi' ? n / KM_PER_MILE : n;
}

// ── Volumen ──────────────────────────────────────────────────
export function toMl(value, unit = 'l') {
    const n = numeric(value);
    if (!Number.isFinite(n)) return null;
    if (unit === 'gal_us') return n * ML_PER_GALLON_US;
    if (unit === 'gal_uk') return n * ML_PER_GALLON_UK;
    return n * ML_PER_LITER;
}

export function fromMl(ml, unit = 'l') {
    const n = numeric(ml);
    if (!Number.isFinite(n)) return null;
    if (unit === 'gal_us') return n / ML_PER_GALLON_US;
    if (unit === 'gal_uk') return n / ML_PER_GALLON_UK;
    return n / ML_PER_LITER;
}

/** Convierte una cantidad en la unidad elegida a galones US (canónico). */
export function toUsGallons(value, unit = 'gal_us') {
    const ml = toMl(value, unit);
    return ml == null ? null : ml / ML_PER_GALLON_US;
}

/** Convierte galones US (canónico) a la unidad elegida. */
export function fromUsGallons(gallons, unit = 'gal_us') {
    const n = numeric(gallons);
    if (!Number.isFinite(n)) return null;
    return fromMl(n * ML_PER_GALLON_US, unit);
}

// ── Precio por volumen ───────────────────────────────────────
/** Precio por galón US → precio por la unidad elegida. */
export function priceFromUsGallon(pricePerUsGallon, unit = 'gal_us') {
    const n = numeric(pricePerUsGallon);
    if (!Number.isFinite(n)) return null;
    const volume = fromUsGallons(1, unit);
    return volume > 0 ? n / volume : null;
}

/** Precio por la unidad elegida → precio por galón US. */
export function priceToUsGallon(pricePerUnit, unit = 'gal_us') {
    const n = numeric(pricePerUnit);
    if (!Number.isFinite(n)) return null;
    const volume = fromUsGallons(1, unit);
    return volume > 0 ? n * volume : null;
}

// ── Consumo ──────────────────────────────────────────────────
/**
 * Convierte km/galón US (canónico) a la unidad de consumo elegida.
 * Devuelve null cuando no hay una economía válida (0 o negativa).
 */
export function consumptionFromKmPerUsGallon(kmPerUsGallon, unit = 'km_l') {
    const n = numeric(kmPerUsGallon);
    if (!Number.isFinite(n) || n <= 0) return null;
    const kmPerLiter = n / (ML_PER_GALLON_US / ML_PER_LITER);
    if (unit === 'l_100km') return 100 / kmPerLiter;
    if (unit === 'mpg_us') return n / KM_PER_MILE;
    if (unit === 'mpg_uk') return (n * US_GALLONS_PER_UK_GALLON) / KM_PER_MILE;
    if (unit === 'km_gal_us') return n;
    if (unit === 'km_gal_uk') return n * US_GALLONS_PER_UK_GALLON;
    if (unit === 'mi_l') return kmPerLiter / KM_PER_MILE;
    return kmPerLiter;
}

/** Convierte la unidad de consumo elegida a km/galón US (canónico). */
export function consumptionToKmPerUsGallon(value, unit = 'km_l') {
    const n = numeric(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (unit === 'l_100km') return (100 / n) * (ML_PER_GALLON_US / ML_PER_LITER);
    if (unit === 'mpg_us') return n * KM_PER_MILE;
    if (unit === 'mpg_uk') return (n * KM_PER_MILE) / US_GALLONS_PER_UK_GALLON;
    if (unit === 'km_gal_us') return n;
    if (unit === 'km_gal_uk') return n / US_GALLONS_PER_UK_GALLON;
    if (unit === 'mi_l') return n * KM_PER_MILE * (ML_PER_GALLON_US / ML_PER_LITER);
    return n * (ML_PER_GALLON_US / ML_PER_LITER);
}

// ── Etiquetas i18n ───────────────────────────────────────────
export const distanceLabelKey = (unit) => `units.distance.${oneOf(unit, DISTANCE_UNITS, 'km')}`;
export const volumeLabelKey = (unit) => `units.volume.${oneOf(unit, VOLUME_UNITS, 'gal_us')}`;
export const consumptionLabelKey = (unit) => `units.consumption.${oneOf(unit, CONSUMPTION_UNITS, 'km_l')}`;

/** Etiqueta corta para inputs y tablas (sin depender de i18n). */
export function shortUnitLabel(unit) {
    return {
        km: 'km', mi: 'mi',
        l: 'L', gal_us: 'gal US', gal_uk: 'gal UK',
        km_gal_us: 'km/gal', km_gal_uk: 'km/gal UK', km_l: 'km/L', mi_l: 'mi/L',
        l_100km: 'L/100 km', mpg_us: 'MPG US', mpg_uk: 'MPG UK',
    }[unit] || unit;
}

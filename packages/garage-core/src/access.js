/**
 * Reglas de acceso compartidas por las rutas con dos audiencias (docs §8.6):
 * personal del taller (JWT normal) y PWA personal emparejada (JWT de vínculo).
 *
 * Un token de vínculo solo alcanza SU vehículo y solo si el consentimiento
 * granular (`permissions_json`) autoriza el tipo de dato. El servidor comprueba
 * siempre esta frontera; la UI no es una frontera de seguridad.
 *
 * Las consultas al store son asíncronas (SQLite y Postgres), por eso estas
 * funciones devuelven promesas.
 */
import { canAccessVehicle } from '@obd2/shop-core';
import { forbidden, notFound } from './errors.js';

export const isLink = (ctx) => ctx.authType === 'link';

/** Vehículo legible para el actor (link: solo el suyo). */
export async function readableVehicle(store, ctx, vehicleId) {
    if (isLink(ctx)) {
        if (String(vehicleId) !== String(ctx.vehicleId)) {
            throw notFound('Vehículo no encontrado');
        }
        return store.getVehicle(ctx.orgId, ctx.vehicleId);
    }
    const vehicle = await store.getVehicle(ctx.orgId, vehicleId);
    if (!vehicle || !canAccessVehicle({ role: ctx.role, userId: ctx.userId }, vehicle)) {
        throw notFound('Vehículo no encontrado');
    }
    return vehicle;
}

/** El vínculo no puede apuntar a otro vehículo ni intentarlo. */
export function assertLinkVehicleBody(ctx) {
    if (isLink(ctx) && ctx.body?.vehicleId && String(ctx.body.vehicleId) !== String(ctx.vehicleId)) {
        throw notFound('Vehículo no encontrado');
    }
}

/** El vínculo debe estar activo y autorizar al menos uno de los tipos dados. */
export async function assertLinkPermission(store, ctx, ...kinds) {
    if (!isLink(ctx)) return;
    const link = await store.getVehicleLinkById(ctx.linkId);
    if (!link || link.status !== 'active') throw forbidden('El vínculo ya no está activo');
    if (!kinds.some(kind => link.permissions?.[kind])) {
        throw forbidden('La app del cliente no autorizó subir este tipo de dato');
    }
}

/**
 * Filtros de lista comunes: el vínculo se limita a su vehículo y un member
 * `customer` a los vehículos de su ficha. Si el cliente no tiene vehículos,
 * la lista queda vacía (`vehicleIds: []`) sin consultar de más.
 * Soporta filtro por `locationId` (ubicación del taller).
 */
export async function vehicleListFilters(store, ctx, { limit, offset }) {
    const filters = { limit, offset };
    if (ctx.query.get('vehicle')) filters.vehicleId = ctx.query.get('vehicle');
    if (ctx.query.get('location')) filters.locationId = ctx.query.get('location');
    if (ctx.query.get('from')) filters.from = ctx.query.get('from');
    if (ctx.query.get('to')) filters.to = ctx.query.get('to');
    if (isLink(ctx)) {
        filters.vehicleId = ctx.vehicleId;
    } else if (ctx.role === 'customer') {
        const own = await store.getCustomerByUser(ctx.orgId, ctx.userId);
        filters.vehicleIds = own
            ? (await store.listVehicles(ctx.orgId, { customerId: own.id, limit: 200 })).items.map(v => v.id)
            : [];
    }
    return filters;
}

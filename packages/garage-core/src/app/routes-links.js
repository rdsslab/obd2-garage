/**
 * Emparejamiento PWA personal ↔ taller (docs §7.6 y §8.3).
 *
 * Flujo: el taller genera un código de 8 caracteres por vehículo (TTL 10 min,
 * un solo uso, guarda solo el HMAC) y lo comparte como texto o QR. La PWA
 * personal lo acepta SIN cuenta: recibe un JWT de vínculo (typ 'link') que
 * solo autoriza ese vehículo. El consentimiento es granular y revocable.
 *
 * Seguridad (docs §914): hash con pepper (JWT_KEY), TTL, un solo uso, límite
 * de intentos por código y por IP.
 */
import crypto from 'node:crypto';
import {
    uuidv7, can, createPairingCode, normalizePairingCode, normalizePermissions,
    PAIRING_TTL_MS, PAIRING_MAX_ATTEMPTS,
} from '@obd2/shop-core';
import {
    unauthorized, forbidden, notFound, badRequest, tooManyRequests,
} from '../errors.js';
import { signJwt } from '../auth.js';
import { transaction } from './db.js';

const hashCode = (code, pepper) =>
    crypto.createHmac('sha256', String(pepper)).update(String(code)).digest('hex');

/** JWT de vínculo: identidad del dispositivo para UN vehículo. */
const LINK_TOKEN_TTL = 365 * 24 * 3600;

const publicLink = (link) => ({
    id: link.id,
    orgId: link.orgId,
    vehicleId: link.vehicleId,
    status: link.status,
    permissions: link.permissions,
    createdAt: link.createdAt,
    acceptedAt: link.acceptedAt ?? null,
    revokedAt: link.revokedAt ?? null,
    expiresAt: link.expiresAt ?? null,
});

export function registerLinkRoutes(router, { store, db, audit, jwtKey, consumePairingAttempt }) {
    // ----------------------------------------------- generar código (taller)

    router.add('POST', '/vehicles/:id/pairing-code', { scope: 'org', capability: 'vehicle.update' }, async (ctx) => {
        const vehicle = await store.getVehicle(ctx.orgId, ctx.params.id);
        if (!vehicle) throw notFound('Vehículo no encontrado');

        const code = createPairingCode(() => crypto.randomBytes(4).readUInt32LE() / 2 ** 32);
        const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
        const permissions = normalizePermissions(null);

        return await transaction(db, async () => {
            // Un solo código pendiente por vehículo: los anteriores caducan.
            for (const old of await store.listVehicleLinks(ctx.orgId, { vehicleId: vehicle.id, status: 'pending' })) {
                await store.updateVehicleLink(ctx.orgId, old.id, { status: 'revoked', revokedAt: new Date().toISOString() });
            }
            const link = await store.createVehicleLink({
                id: uuidv7(), orgId: ctx.orgId, vehicleId: vehicle.id,
                codeHash: hashCode(code, jwtKey), permissions,
                createdBy: ctx.userId, expiresAt,
            });
            await audit(ctx, 'vehicle_link.create', 'vehicle_link', link.id, {
                after: { vehicleId: vehicle.id, expiresAt },
            });
            return {
                code,
                expiresAt,
                link: publicLink(link),
            };
        });
    });

    // ------------------------------------------------------ lista (taller)

    router.add('GET', '/vehicle-links', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const filters = {
            vehicleId: ctx.query.get('vehicle') || null,
            status: ctx.query.get('status') || null,
            limit: Math.min(Math.max(1, Number(ctx.query.get('limit')) || 50), 200),
        };
        if (filters.status && !['pending', 'active', 'revoked'].includes(filters.status)) {
            throw badRequest('Estado desconocido', { status: 'usar pending|active|revoked' });
        }
        // Un member 'customer' solo ve los vínculos de SUS vehículos.
        if (ctx.role === 'customer') {
            const own = await store.getCustomerByUser(ctx.orgId, ctx.userId);
            const ownIds = own
                ? (await store.listVehicles(ctx.orgId, { customerId: own.id, limit: 200 })).items.map(v => v.id)
                : [];
            return { items: (await store.listVehicleLinks(ctx.orgId, filters))
                .filter(link => ownIds.includes(link.vehicleId)) };
        }
        return { items: await store.listVehicleLinks(ctx.orgId, filters) };
    });

    // ------------------------------------------------- aceptar (PWA personal)

    router.add('POST', '/vehicle-links/accept', { scope: 'public' }, async (ctx) => {
        if (!consumePairingAttempt(ctx.ip ?? 'desconocida')) {
            throw tooManyRequests('Demasiados intentos; espera un minuto');
        }
        const code = normalizePairingCode(ctx.body?.code);
        if (!code) throw badRequest('Código de emparejamiento inválido', { code: 'formato' });
        const link = await store.findVehicleLinkByCodeHash(hashCode(code, jwtKey));
        if (!link) throw unauthorized('Código inválido o caducado');

        if (link.expiresAt && Date.parse(link.expiresAt) < Date.now()) {
            await store.updateVehicleLink(link.orgId, link.id, { status: 'revoked', revokedAt: new Date().toISOString() });
            throw unauthorized('El código caducó; pide uno nuevo al taller');
        }
        if (link.attempts >= PAIRING_MAX_ATTEMPTS) {
            await store.updateVehicleLink(link.orgId, link.id, { status: 'revoked', revokedAt: new Date().toISOString() });
            throw unauthorized('Demasiados intentos con este código');
        }
        const permissions = normalizePermissions(ctx.body?.permissions, link.permissions);

        const vehicle = await store.getVehicle(link.orgId, link.vehicleId);
        if (!vehicle) throw notFound('El vehículo del vínculo ya no existe');
        const org = await store.getOrg(link.orgId);
        const now = new Date().toISOString();

        return await transaction(db, async () => {
            const accepted = await store.updateVehicleLink(link.orgId, link.id, {
                status: 'active', acceptedAt: now, permissions,
            });
            await store.writeAudit({
                id: uuidv7(), orgId: link.orgId, actorUserId: null, actorRole: 'customer',
                action: 'vehicle_link.accept', entity: 'vehicle_link', entityId: link.id,
                before: { status: 'pending' }, after: { status: 'active', permissions },
                ip: ctx.ip, userAgent: ctx.userAgent,
            });
            const token = signJwt({
                sub: link.id, typ: 'link', org: link.orgId, veh: link.vehicleId,
            }, jwtKey, { ttlSeconds: LINK_TOKEN_TTL });
            return {
                token,
                tokenType: 'Bearer',
                link: publicLink(accepted),
                vehicle: {
                    id: vehicle.id, plate: vehicle.plate,
                    make: vehicle.make, model: vehicle.model, year: vehicle.year,
                },
                org: { id: org.id, name: org.name },
            };
        });
    });

    // --------------------------------------------- estado (token de vínculo)

    router.add('GET', '/link/me', { scope: 'link' }, async (ctx) => {
        const link = await store.getVehicleLinkById(ctx.linkId);
        if (!link || link.status !== 'active') throw unauthorized('El vínculo ya no está activo');
        const vehicle = await store.getVehicle(link.orgId, link.vehicleId);
        const org = await store.getOrg(link.orgId);
        return {
            link: publicLink(link),
            vehicle: vehicle && {
                id: vehicle.id, plate: vehicle.plate,
                make: vehicle.make, model: vehicle.model, year: vehicle.year,
                odometerCurrentM: vehicle.odometerCurrentM,
            },
            org: org && { id: org.id, name: org.name },
        };
    });

    // --------------------------------- permisos y revocación (vínculo o admin)

    router.add('PATCH', '/vehicle-links/:id', { scope: 'any' }, async (ctx) => {
        if (!(ctx.body && typeof ctx.body.permissions === 'object' && ctx.body.permissions !== null)) {
            throw badRequest('permissions debe ser un objeto', { permissions: 'requerido' });
        }
        return await transaction(db, async () => {
            const link = await store.getVehicleLinkById(ctx.params.id);
            if (!link || link.orgId !== ctx.orgId) throw notFound('Vínculo no encontrado');
            if (ctx.authType === 'link') {
                if (ctx.linkId !== link.id || link.status !== 'active') throw forbidden('No puedes modificar este vínculo');
            } else if (!can(ctx.role, 'vehicle.archive')) {
                throw forbidden('Solo el propietario o un administrador puede modificar este vínculo');
            }
            const before = { permissions: link.permissions };
            const permissions = normalizePermissions(ctx.body.permissions, link.permissions);
            const updated = await store.updateVehicleLink(ctx.orgId, link.id, { permissions });
            await audit(ctx, 'vehicle_link.update', 'vehicle_link', link.id, { before, after: { permissions } });
            return { link: publicLink(updated) };
        });
    });

    router.add('DELETE', '/vehicle-links/:id', { scope: 'any' }, async (ctx) => (
        await transaction(db, async () => {
            const link = await store.getVehicleLinkById(ctx.params.id);
            if (!link || link.orgId !== ctx.orgId) throw notFound('Vínculo no encontrado');
            if (ctx.authType === 'link') {
                if (ctx.linkId !== link.id) throw forbidden('No puedes revocar este vínculo');
            } else if (!can(ctx.role, 'vehicle.archive')) {
                throw forbidden('Solo el propietario o un administrador puede revocar este vínculo');
            }
            if (link.status === 'revoked') return { revoked: true };
            const updated = await store.updateVehicleLink(ctx.orgId, link.id, {
                status: 'revoked', revokedAt: new Date().toISOString(),
            });
            await audit(ctx, 'vehicle_link.revoke', 'vehicle_link', link.id, { before: { status: link.status } });
            return { revoked: true, link: publicLink(updated) };
        })
    ));
}

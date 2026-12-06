/**
 * Handlers de emparejamiento (vehicle links): códigos, aceptación, revocación.
 */
import { asyncHandler, resolveOrgId, requireCapability, canAccessVehicle, generateId, nowIso, audit, badRequest, notFound, conflict } from './utils.js';
import crypto from 'crypto';

const PAIRING_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;

function generatePairingCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
}

async function hashCode(code) {
    const encoder = new TextEncoder();
    const data = encoder.encode(code + (process.env.PAIRING_SALT || 'obd2-garage'));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function registerLinkHandlers(app, prefix) {
    const { Vehicle, VehicleLink } = app.models;

    // POST /vehicles/:id/pairing-code - Generar código
    app.post(`${prefix}/vehicles/:id/pairing-code`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.write');

        const vehicle = await Vehicle.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        // Limpiar códigos expirados/revocados antiguos
        await VehicleLink.destroy({
            where: { vehicle_id: vehicle.id, org_id: orgId, status: ['revoked', 'pending'] },
        });

        const code = generatePairingCode();
        const codeHash = await hashCode(code);
        const expiresAt = new Date(Date.now() + PAIRING_TTL_MIN * 60 * 1000);

        const link = await VehicleLink.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: vehicle.id,
            code_hash: codeHash,
            permissions_json: req.body.permissions || { dtc: true, recordings: false, attachments: false },
            status: 'pending',
            created_by: req.openfusionapi.user.admin.iduser,
            expires_at: expiresAt,
        });

        const personalAppUrl = process.env.PERSONAL_APP_URL || 'https://rdsslab.github.io/obd2-garage/';
        const pairingUrl = `${personalAppUrl}?vinculo=${code}&servidor=${encodeURIComponent(req.protocol + '://' + req.get('host'))}`;

        res.json({
            code,
            expiresAt: expiresAt.toISOString(),
            pairingUrl,
            linkId: link.id,
            permissions: link.permissions_json,
        });
    }));

    // POST /vehicle-links/accept - Aceptar código (desde PWA personal)
    app.post(`${prefix}/vehicle-links/accept`, asyncHandler(async (req, res) => {
        const { code, permissions } = req.body;
        if (!code) throw badRequest('code es obligatorio');

        const codeHash = await hashCode(code);
        const link = await VehicleLink.findOne({
            where: { code_hash: codeHash, status: 'pending', deleted_at: null },
            include: [{ model: Vehicle, as: 'vehicle', required: true }],
        });
        if (!link) throw notFound('Código inválido o ya usado');

        if (link.expires_at && new Date(link.expires_at) < new Date()) {
            await link.update({ status: 'revoked' });
            throw badRequest('El código ha expirado');
        }

        if (link.attempts >= MAX_ATTEMPTS) {
            await link.update({ status: 'revoked' });
            throw badRequest('Demasiados intentos');
        }

        await link.increment('attempts');

        // Permisos: merge de lo que pide el usuario con lo que permite el taller
        const userPerms = permissions || { dtc: false, recordings: false, attachments: false };
        const allowedPerms = link.permissions_json || {};
        const finalPerms = {};
        for (const key of Object.keys(allowedPerms)) {
            finalPerms[key] = allowedPerms[key] && userPerms[key];
        }

        await link.update({
            status: 'active',
            permissions_json: finalPerms,
            accepted_at: nowIso(),
        });

        // Generar token JWT para la PWA personal (compatibilidad)
        const token = `link_${link.id}_${Date.now()}`;

        res.json({
            token,
            link: {
                id: link.id,
                vehicleId: link.vehicle.id,
                vehicle: { plate: link.vehicle.plate, make: link.vehicle.make, model: link.vehicle.model },
                permissions: finalPerms,
                acceptedAt: link.accepted_at,
            },
        });
    }));

    // GET /vehicle-links - Listar enlaces (taller)
    app.get(`${prefix}/vehicle-links`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.read');

        const { Vehicle } = app.models;
        const links = await VehicleLink.findAll({
            where: { org_id: orgId, deleted_at: null },
            include: [{ model: Vehicle, as: 'vehicle', attributes: ['id', 'plate', 'make', 'model'] }],
            order: [['created_at', 'DESC']],
        });

        res.json({ items: links });
    }));

    // GET /vehicle-links?vehicle=:id - Enlaces de un vehículo
    app.get(`${prefix}/vehicle-links`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.read');

        const vehicleId = req.query.vehicle;
        if (!vehicleId) throw badRequest('vehicle query param es obligatorio');

        const links = await VehicleLink.findAll({
            where: { org_id: orgId, vehicle_id: vehicleId, deleted_at: null },
            order: [['created_at', 'DESC']],
        });

        res.json({ items: links });
    }));

    // DELETE /vehicle-links/:id - Revocar enlace
    app.delete(`${prefix}/vehicle-links/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.archive'); // Solo admin/owner pueden revocar

        const link = await VehicleLink.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!link) throw notFound('Enlace no encontrado');
        if (link.status === 'revoked') throw badRequest('El enlace ya está revocado');

        await link.update({ status: 'revoked', revoked_at: nowIso() });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId: link.org_id, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'vehicle_link.revoke', entity: 'vehicle_link', entityId: link.id,
            before: { status: link.status }, after: { status: 'revoked' },
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ revoked: true, id: link.id });
    }));
}
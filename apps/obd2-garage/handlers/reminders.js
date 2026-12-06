/**
 * Handlers de recordatorios: CRUD + ack/cancel.
 */
import { asyncHandler, resolveOrgId, requireCapability, canAccessVehicle, generateId, nowIso, audit, badRequest, notFound, conflict, paginate } from './utils.js';
import { Op } from 'sequelize';

const KINDS = ['maintenance', 'inspection', 'insurance', 'other'];
const CHANNELS = ['in_app', 'email'];
const STATUSES = ['pending', 'sent', 'ack', 'cancelled'];

export function registerReminderHandlers(app, prefix) {
    const { Vehicle, Reminder } = app.models;

    // GET /reminders
    app.get(`${prefix}/reminders`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = { org_id: orgId };
        if (req.query.vehicle) where.vehicle_id = req.query.vehicle;
        if (req.query.kind) where.kind = req.query.kind;
        if (req.query.status) where.status = req.query.status;
        if (req.query.from) where.due_at = { [Op.gte]: new Date(req.query.from) };
        if (req.query.to) {
            where.due_at = { ...where.due_at, [Op.lte]: new Date(req.query.to) };
        }

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await Reminder.findAndCountAll({
            where, limit, offset, order: [[Op.col('due_at'), 'ASC'], ['created_at', 'ASC']],
            include: [{ model: app.models.Vehicle, as: 'vehicle', attributes: ['id', 'plate'] }],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // GET /reminders/:id
    app.get(`${prefix}/reminders/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const reminder = await Reminder.findOne({
            where: { id: req.params.id, org_id: orgId },
            include: [{ model: app.models.Vehicle, as: 'vehicle', attributes: ['id', 'plate'] }],
        });
        if (!reminder) throw notFound('Recordatorio no encontrado');

        const vehicle = await app.models.Vehicle.findByPk(reminder.vehicle_id);
        if (!await canAccessVehicle(req.membership, vehicle)) throw notFound('Recordatorio no encontrado');

        res.json({ reminder });
    }));

    // POST /reminders
    app.post(`${prefix}/reminders`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.write');

        const body = req.body;
        if (!body.vehicleId) throw badRequest('vehicleId es obligatorio');
        if (!body.dueAt && body.dueM === undefined) throw badRequest('dueAt o dueM es obligatorio');

        const vehicle = await app.models.Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        const kind = body.kind || 'maintenance';
        if (!KINDS.includes(kind)) throw badRequest('kind inválido');

        const channel = body.channel || 'in_app';
        if (!CHANNELS.includes(channel)) throw badRequest('channel inválido');

        const status = body.status || 'pending';
        if (!STATUSES.includes(status)) throw badRequest('status inválido');

        const dueAt = body.dueAt ? new Date(body.dueAt) : null;
        const dueM = body.dueM !== undefined ? parseInt(body.dueM) : null;

        const reminder = await Reminder.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: vehicle.id,
            kind,
            due_at: dueAt,
            due_m: dueM,
            channel,
            status,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'reminder.create', entity: 'reminder', entityId: reminder.id, after: reminder.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ reminder });
    }));

    // PATCH /reminders/:id
    app.patch(`${prefix}/reminders/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.write');

        const reminder = await Reminder.findOne({ where: { id: req.params.id, org_id: orgId } });
        if (!reminder) throw notFound('Recordatorio no encontrado');

        const vehicle = await app.models.Vehicle.findByPk(reminder.vehicle_id);
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Recordatorio no encontrado');

        const allowed = ['due_at', 'due_m', 'kind', 'channel', 'status'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) {
                if (key === 'kind' && !KINDS.includes(req.body[key])) throw badRequest('kind inválido');
                if (key === 'channel' && !CHANNELS.includes(req.body[key])) throw badRequest('channel inválido');
                if (key === 'status' && !STATUSES.includes(req.body[key])) throw badRequest('status inválido');
                updates[key] = req.body[key];
            }
        }

        const before = reminder.toJSON();
        await reminder.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'reminder.update', entity: 'reminder', entityId: reminder.id, before, after: reminder.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ reminder });
    }));

    // POST /reminders/:id/ack
    app.post(`${prefix}/reminders/:id/ack`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.read');

        const reminder = await Reminder.findOne({ where: { id: req.params.id, org_id: orgId } });
        if (!reminder) throw notFound('Recordatorio no encontrado');

        const vehicle = await app.models.Vehicle.findByPk(reminder.vehicle_id);
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Recordatorio no encontrado');

        await reminder.update({ status: 'ack', acknowledged_at: nowIso() });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'reminder.ack', entity: 'reminder', entityId: reminder.id,
            before: { status: reminder.status }, after: { status: 'ack' },
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ reminder });
    }));

    // POST /reminders/:id/cancel
    app.post(`${prefix}/reminders/:id/cancel`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.write');

        const reminder = await Reminder.findOne({ where: { id: req.params.id, org_id: orgId } });
        if (!reminder) throw notFound('Recordatorio no encontrado');

        const vehicle = await app.models.Vehicle.findByPk(reminder.vehicle_id);
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Recordatorio no encontrado');

        await reminder.update({ status: 'cancelled' });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'reminder.cancel', entity: 'reminder', entityId: reminder.id,
            before: { status: reminder.status }, after: { status: 'cancelled' },
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ reminder });
    }));
}
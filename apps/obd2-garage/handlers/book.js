/**
 * Handlers del libro del taller: combustible, gastos, planes y registros de mantenimiento.
 */
import { asyncHandler, resolveOrgId, requireCapability, canAccessVehicle, generateId, nowIso, audit, badRequest, notFound, conflict, paginate } from './utils.js';
import { Op } from 'sequelize';

export function registerBookHandlers(app, prefix) {
    const { Vehicle, Customer, FuelType, MaintenanceType, FuelEntry, Expense, MaintenancePlan, MaintenanceRecord } = app.models;

    // ============================================================
    // COMBUSTIBLE
    // ============================================================

    // GET /fuel-entries
    app.get(`${prefix}/fuel-entries`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = await buildCostFilters(req, membership, { Vehicle: app.models.Vehicle, Customer: app.models.Customer });
        where.org_id = orgId;
        where.deleted_at = null;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await FuelEntry.findAndCountAll({
            where, limit, offset, order: [['filled_at', 'DESC']],
            include: [
                { model: Vehicle, as: 'vehicle', attributes: ['id', 'plate', 'make', 'model'] },
                { model: FuelType, as: 'fuelType', attributes: ['id', 'code', 'name'] },
            ],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // POST /fuel-entries
    app.post(`${prefix}/fuel-entries`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const body = req.body;
        if (!body.vehicleId || !body.filledAt || !body.odometerM || !body.volumeMl || !body.totalCents) {
            throw badRequest('vehicleId, filledAt, odometerM, volumeMl, totalCents son obligatorios');
        }

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        if (body.fuelTypeId) {
            const ft = await FuelType.findOne({ where: { id: body.fuelTypeId, deleted_at: null } });
            if (!ft || (ft.org_id && ft.org_id !== orgId)) throw badRequest('Tipo de combustible no válido');
        }

        const entry = await FuelEntry.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: body.vehicleId,
            filled_at: body.filledAt,
            odometer_m: body.odometerM,
            volume_ml: body.volumeMl,
            total_cents: body.totalCents,
            currency: body.currency || vehicle.currency,
            fuel_type_id: body.fuelTypeId || null,
            is_full: body.isFull ?? true,
            station: body.station,
            notes: body.notes,
            attachment_id: body.attachmentId || null,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'fuel_entry.create', entity: 'fuel_entry', entityId: entry.id, after: entry.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        // Avanzar odómetro
        if (vehicle.odometer_current_m === null || body.odometerM > vehicle.odometer_current_m) {
            await vehicle.update({ odometer_current_m: body.odometerM });
        }

        res.status(201).json({ entry });
    }));

    // PATCH /fuel-entries/:id
    app.patch(`${prefix}/fuel-entries/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const entry = await FuelEntry.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!entry) throw notFound('Llenado no encontrado');
        if (!membership.role === 'owner' || 'admin' || entry.created_by === req.openfusionapi.user.admin.iduser) {
            // Solo autor o admin pueden editar
            if (!['owner', 'admin'].includes(membership.role) && entry.created_by !== req.openfusionapi.user.admin.iduser) {
                throw forbidden('Solo el autor o un admin pueden editar');
            }
        }

        const allowed = ['filled_at', 'odometer_m', 'volume_ml', 'total_cents', 'currency', 'fuel_type_id', 'is_full', 'station', 'notes', 'attachment_id'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }

        const before = entry.toJSON();
        await entry.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId: entry.org_id, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'fuel_entry.update', entity: 'fuel_entry', entityId: entry.id, before, after: entry.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ entry });
    }));

    // DELETE /fuel-entries/:id
    app.delete(`${prefix}/fuel-entries/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const entry = await FuelEntry.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!entry) throw notFound('Llenado no encontrado');
        if (!['owner', 'admin'].includes(membership.role) && entry.created_by !== req.openfusionapi.user.admin.iduser) {
            throw forbidden('Solo el autor o un admin pueden borrar');
        }

        const before = entry.toJSON();
        await entry.destroy();

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'fuel_entry.delete', entity: 'fuel_entry', entityId: entry.id, before,
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ deleted: true, id: entry.id });
    }));

    // ============================================================
    // GASTOS
    // ============================================================

    // GET /expenses
    app.get(`${prefix}/expenses`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = await buildCostFilters(req, membership, { Vehicle: app.models.Vehicle, Customer: app.models.Customer });
        where.org_id = orgId;
        where.deleted_at = null;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await Expense.findAndCountAll({
            where, limit, offset, order: [['incurred_at', 'DESC']],
            include: [
                { model: Vehicle, as: 'vehicle', attributes: ['id', 'plate', 'make', 'model'] },
            ],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // POST /expenses
    app.post(`${prefix}/expenses`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const body = req.body;
        if (!body.vehicleId || !body.category || !body.incurredAt || !body.amountCents) {
            throw badRequest('vehicleId, category, incurredAt, amountCents son obligatorios');
        }

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        const expense = await Expense.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: body.vehicleId,
            category: body.category,
            incurred_at: body.incurredAt,
            odometer_m: body.odometerM || null,
            amount_cents: body.amountCents,
            currency: body.currency || vehicle.currency,
            vendor: body.vendor,
            notes: body.notes,
            attachment_id: body.attachmentId || null,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'expense.create', entity: 'expense', entityId: expense.id, after: expense.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ expense });
    }));

    // PATCH /expenses/:id
    app.patch(`${prefix}/expenses/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const expense = await Expense.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!expense) throw notFound('Gasto no encontrado');
        if (!['owner', 'admin'].includes(membership.role) && expense.created_by !== req.openfusionapi.user.admin.iduser) {
            throw forbidden('Solo el autor o un admin pueden editar');
        }

        const allowed = ['category', 'incurred_at', 'odometer_m', 'amount_cents', 'currency', 'vendor', 'notes', 'attachment_id'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }

        const before = expense.toJSON();
        await expense.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'expense.update', entity: 'expense', entityId: expense.id, before, after: expense.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ expense });
    }));

    // DELETE /expenses/:id
    app.delete(`${prefix}/expenses/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const expense = await Expense.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!expense) throw notFound('Gasto no encontrado');
        if (!['owner', 'admin'].includes(membership.role) && expense.created_by !== req.openfusionapi.user.admin.iduser) {
            throw forbidden('Solo el autor o un admin pueden borrar');
        }

        const before = expense.toJSON();
        await expense.destroy();

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'expense.delete', entity: 'expense', entityId: expense.id, before,
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ deleted: true, id: expense.id });
    }));

    // ============================================================
    // PLANES DE MANTENIMIENTO
    // ============================================================

    // GET /maintenance-plans
    app.get(`${prefix}/maintenance-plans`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = { org_id: orgId, deleted_at: null };
        if (req.query.vehicle) where.vehicle_id = req.query.vehicle;
        if (req.query.activeOnly === 'true') where.active = true;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await MaintenancePlan.findAndCountAll({
            where, limit, offset, order: [['updated_at', 'DESC']],
            include: [
                { model: Vehicle, as: 'vehicle', attributes: ['id', 'plate'] },
                { model: MaintenanceType, as: 'maintenanceType', attributes: ['id', 'name'] },
            ],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // POST /maintenance-plans
    app.post(`${prefix}/maintenance-plans`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const body = req.body;
        if (!body.vehicleId) throw badRequest('vehicleId es obligatorio');
        if (!body.intervalKm && !body.intervalMonths) throw badRequest('intervalKm o intervalMonths es obligatorio');

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        if (body.maintenanceTypeId) {
            const mt = await MaintenanceType.findOne({ where: { id: body.maintenanceTypeId, deleted_at: null } });
            if (!mt || (mt.org_id && mt.org_id !== orgId)) throw badRequest('Tipo de mantenimiento no válido');
        }

        const plan = await MaintenancePlan.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: body.vehicleId,
            maintenance_type_id: body.maintenanceTypeId || null,
            interval_km: body.intervalKm || null,
            interval_months: body.intervalMonths || null,
            last_service_m: body.lastServiceM || null,
            last_service_at: body.lastServiceAt || null,
            next_due_m: body.nextDueM || null,
            next_due_at: body.nextDueAt || null,
            active: body.active ?? true,
            notes: body.notes,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'maintenance_plan.create', entity: 'maintenance_plan', entityId: plan.id, after: plan.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ plan });
    }));

    // PATCH /maintenance-plans/:id
    app.patch(`${prefix}/maintenance-plans/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const plan = await MaintenancePlan.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!plan) throw notFound('Plan no encontrado');

        const allowed = ['maintenance_type_id', 'interval_km', 'interval_months', 'last_service_m', 'last_service_at', 'next_due_m', 'next_due_at', 'active', 'notes'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }

        const before = plan.toJSON();
        await plan.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'maintenance_plan.update', entity: 'maintenance_plan', entityId: plan.id, before, after: plan.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ plan });
    }));

    // DELETE /maintenance-plans/:id
    app.delete(`${prefix}/maintenance-plans/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const plan = await MaintenancePlan.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!plan) throw notFound('Plan no encontrado');

        const before = plan.toJSON();
        await plan.destroy();

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'maintenance_plan.delete', entity: 'maintenance_plan', entityId: plan.id, before,
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ deleted: true, id: plan.id });
    }));

    // ============================================================
    // REGISTROS DE MANTENIMIENTO
    // ============================================================

    // GET /maintenance-records
    app.get(`${prefix}/maintenance-records`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = { org_id: orgId, deleted_at: null };
        if (req.query.vehicle) where.vehicle_id = req.query.vehicle;
        if (req.query.plan) where.plan_id = req.query.plan;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await MaintenanceRecord.findAndCountAll({
            where, limit, offset, order: [['performed_at', 'DESC']],
            include: [
                { model: Vehicle, as: 'vehicle', attributes: ['id', 'plate'] },
                { model: MaintenanceType, as: 'maintenanceType', attributes: ['id', 'name'] },
                { model: MaintenancePlan, as: 'plan', attributes: ['id'] },
            ],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // POST /maintenance-records
    app.post(`${prefix}/maintenance-records`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const body = req.body;
        if (!body.vehicleId || !body.performedAt || !body.totalCents) {
            throw badRequest('vehicleId, performedAt, totalCents son obligatorios');
        }

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        if (body.planId) {
            const plan = await MaintenancePlan.findOne({ where: { id: body.planId, org_id: orgId, deleted_at: null } });
            if (!plan) throw notFound('Plan no encontrado');
            if (plan.vehicle_id !== vehicle.id) throw badRequest('El plan no pertenece a este vehículo');
        }

        if (body.maintenanceTypeId) {
            const mt = await MaintenanceType.findOne({ where: { id: body.maintenanceTypeId, deleted_at: null } });
            if (!mt || (mt.org_id && mt.org_id !== orgId)) throw badRequest('Tipo de mantenimiento no válido');
        }

        const record = await MaintenanceRecord.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: body.vehicleId,
            plan_id: body.planId || null,
            maintenance_type_id: body.maintenanceTypeId || null,
            performed_at: body.performedAt,
            odometer_m: body.odometerM || null,
            labor_cents: body.laborCents || null,
            parts_cents: body.partsCents || null,
            total_cents: body.totalCents,
            currency: body.currency || vehicle.currency,
            vendor: body.vendor,
            notes: body.notes,
            attachment_id: body.attachmentId || null,
            part_number: body.partNumber || null,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        // Actualizar plan si existe
        if (body.planId) {
            const plan = await MaintenancePlan.findByPk(body.planId);
            if (plan) {
                const updates = {};
                if (body.odometerM) updates.last_service_m = body.odometerM;
                if (body.performedAt) updates.last_service_at = body.performedAt;
                if (plan.interval_km && body.odometerM) updates.next_due_m = body.odometerM + plan.interval_km;
                if (plan.interval_months && body.performedAt) {
                    const next = new Date(body.performedAt);
                    next.setMonth(next.getMonth() + plan.interval_months);
                    updates.next_due_at = next;
                }
                await plan.update(updates);
            }
        }

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'maintenance_record.create', entity: 'maintenance_record', entityId: record.id, after: record.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ record });
    }));

    // PATCH /maintenance-records/:id
    app.patch(`${prefix}/maintenance-records/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const record = await MaintenanceRecord.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!record) throw notFound('Registro no encontrado');
        if (!['owner', 'admin'].includes(membership.role) && record.created_by !== req.openfusionapi.user.admin.iduser) {
            throw forbidden('Solo el autor o un admin pueden editar');
        }

        const allowed = ['plan_id', 'maintenance_type_id', 'performed_at', 'odometer_m', 'labor_cents', 'parts_cents', 'total_cents', 'currency', 'vendor', 'notes', 'attachment_id', 'part_number'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }

        const before = record.toJSON();
        await record.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'maintenance_record.update', entity: 'maintenance_record', entityId: record.id, before, after: record.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ record });
    }));

    // DELETE /maintenance-records/:id
    app.delete(`${prefix}/maintenance-records/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'cost.write');

        const record = await MaintenanceRecord.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!record) throw notFound('Registro no encontrado');
        if (!['owner', 'admin'].includes(membership.role) && record.created_by !== req.openfusionapi.user.admin.iduser) {
            throw forbidden('Solo el autor o un admin pueden borrar');
        }

        const before = record.toJSON();
        await record.destroy();

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'maintenance_record.delete', entity: 'maintenance_record', entityId: record.id, before,
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ deleted: true, id: record.id });
    }));
}

// ============================================================
// Filtros compartidos para costos
// ============================================================

async function buildCostFilters(req, membership, { Vehicle, Customer }) {
    const where = {};
    if (req.query.vehicle) where.vehicle_id = req.query.vehicle;
    if (req.query.from) where[req.query.dateField || 'filled_at'] = { [Op.gte]: new Date(req.query.from) };
    if (req.query.to) where[req.query.dateField || 'filled_at'] = { ...where[req.query.dateField || 'filled_at'], [Op.lte]: new Date(req.query.to) };
    if (membership.role === 'customer') {
        const customer = await Customer.findOne({ where: { user_id: membership.user_id, deleted_at: null } });
        if (!customer) return { vehicle_id: null }; // empty result
        where.vehicle_id = { [Op.in]: (await Vehicle.findAll({ where: { customer_id: customer.id, deleted_at: null } })).map(v => v.id) };
    }
    return where;
}
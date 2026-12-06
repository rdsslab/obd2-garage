/**
 * Handlers de vehículos: CRUD, métricas, timeline, emparejamiento.
 */
import { asyncHandler, resolveOrgId, requireCapability, canAccessVehicle, generateId, nowIso, audit, badRequest, notFound, conflict, paginate, vehicleListFilters } from './utils.js';
import { Op } from 'sequelize';

export function registerVehicleHandlers(app, prefix) {
    const { Vehicle, Customer, Location, FuelType, MaintenancePlan, FuelEntry, Expense, MaintenanceRecord, DtcEvent, Anomaly, Recording, Attachment } = app.models;

    // GET /vehicles - Listar con filtros
    app.get(`${prefix}/vehicles`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = await vehicleListFilters(membership, req.query, { Vehicle, Customer });
        const { limit, offset } = paginate(req.query);

        const { count, rows } = await Vehicle.findAndCountAll({
            where: { ...where, org_id: orgId },
            limit, offset,
            order: [['updated_at', 'DESC']],
            include: [
                { model: Customer, as: 'customer', attributes: ['id', 'name'] },
                { model: Location, as: 'homeLocation', attributes: ['id', 'name'] },
                { model: FuelType, as: 'fuelType', attributes: ['id', 'code', 'name'] },
            ],
        });

        // Añadir nextDue de planes activos
        const vehicleIds = rows.map(v => v.id);
        const plans = await MaintenancePlan.findAll({
            where: { org_id: orgId, vehicle_id: vehicleIds, active: true, deleted_at: null },
            attributes: ['vehicle_id', 'maintenance_type_id', 'next_due_m', 'next_due_at'],
            include: [{ model: app.models.MaintenanceType, as: 'maintenanceType', attributes: ['id', 'name'] }],
        });
        const plansByVehicle = plans.reduce((acc, p) => {
            if (!acc[p.vehicle_id]) acc[p.vehicle_id] = [];
            acc[p.vehicle_id].push(p);
            return acc;
        }, {});

        const items = rows.map(v => ({
            ...v.toJSON(),
            upcoming: (plansByVehicle[v.id] || []).map(p => ({
                maintenanceTypeId: p.maintenance_type_id,
                maintenanceTypeName: p.maintenanceType?.name,
                nextDueM: p.next_due_m,
                nextDueAt: p.next_due_at,
            })),
        }));

        res.json({ items, total: count, limit: parseInt(req.query.limit) || 50, offset: parseInt(req.query.offset) || 0 });
    }));

    // GET /vehicles/:id - Detalle de vehículo
    app.get(`${prefix}/vehicles/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const vehicle = await Vehicle.findOne({
            where: { id: req.params.id, org_id: orgId, deleted_at: null },
            include: [
                { model: Customer, as: 'customer', attributes: ['id', 'name', 'phone', 'email'] },
                { model: Location, as: 'homeLocation', attributes: ['id', 'name', 'address'] },
                { model: FuelType, as: 'fuelType', attributes: ['id', 'code', 'name'] },
            ],
        });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        // Métricas
        const metrics = await getVehicleMetrics(app, orgId, vehicle.id);
        res.json({ vehicle: { ...vehicle.toJSON(), metrics } });
    }));

    // POST /vehicles - Crear vehículo
    app.post(`${prefix}/vehicles`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.create');

        const body = req.body;
        if (body.vin) {
            const existing = await Vehicle.findOne({ where: { org_id: orgId, vin: body.vin, deleted_at: null } });
            if (existing) throw conflict('VIN ya registrado en esta organización');
        }

        // Validar homeLocationId si se proporciona
        if (body.homeLocationId) {
            const loc = await Location.findOne({ where: { id: body.homeLocationId, org_id: orgId, deleted_at: null } });
            if (!loc) throw badRequest('Ubicación no encontrada');
        }

        // Validar customerId si se proporciona
        if (body.customerId) {
            const cust = await Customer.findOne({ where: { id: body.customerId, org_id: orgId, deleted_at: null } });
            if (!cust) throw badRequest('Cliente no encontrado');
        }

        // Validar fuelTypeId
        if (body.fuelTypeId) {
            const ft = await FuelType.findOne({ where: { id: body.fuelTypeId, deleted_at: null } });
            if (!ft || (ft.org_id && ft.org_id !== orgId)) throw badRequest('Tipo de combustible no válido');
        }

        const vehicle = await Vehicle.create({
            id: generateId(),
            org_id: orgId,
            home_location_id: body.homeLocationId || null,
            customer_id: body.customerId || null,
            vin: body.vin || null,
            plate: body.plate?.toUpperCase() || null,
            make: body.make,
            model: body.model,
            year: body.year,
            engine: body.engine,
            color: body.color,
            fuel_type_id: body.fuelTypeId || null,
            tank_capacity_ml: body.tankCapacityMl,
            odometer_initial_m: body.odometerInitialM,
            odometer_current_m: body.odometerCurrentM || body.odometerInitialM,
            currency: body.currency,
            units: body.units,
            status: 'active',
            notes: body.notes,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'vehicle.create', entity: 'vehicle', entityId: vehicle.id, after: vehicle.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ vehicle });
    }));

    // PATCH /vehicles/:id - Actualizar vehículo
    app.patch(`${prefix}/vehicles/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.write');

        const vehicle = await Vehicle.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        // No permitir cambiar VIN si ya existe
        if (req.body.vin && req.body.vin !== vehicle.vin) {
            const existing = await Vehicle.findOne({ where: { org_id: orgId, vin: req.body.vin, deleted_at: null } });
            if (existing) throw conflict('VIN ya registrado');
        }

        const allowed = [
            'home_location_id', 'customer_id', 'vin', 'plate', 'make', 'model', 'year',
            'engine', 'color', 'fuel_type_id', 'tank_capacity_ml', 'odometer_current_m',
            'currency', 'units', 'status', 'notes'
        ];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }
        if (updates.plate) updates.plate = updates.plate.toUpperCase();

        const before = vehicle.toJSON();
        await vehicle.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'vehicle.update', entity: 'vehicle', entityId: vehicle.id, before, after: vehicle.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ vehicle });
    }));

    // DELETE /vehicles/:id - Archivar vehículo (owner/admin)
    app.delete(`${prefix}/vehicles/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.archive');

        const vehicle = await Vehicle.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        const before = vehicle.toJSON();
        await vehicle.update({ status: 'archived' });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'vehicle.archive', entity: 'vehicle', entityId: vehicle.id, before, after: { status: 'archived' },
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ archived: true, id: vehicle.id });
    }));

    // GET /vehicles/:id/metrics - Métricas del vehículo
    app.get(`${prefix}/vehicles/:id/metrics`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const vehicle = await Vehicle.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        const metrics = await getVehicleMetrics(app, orgId, vehicle.id, {
            lookaheadKm: parseInt(req.query.lookaheadKm) || 1000,
            lookaheadDays: parseInt(req.query.lookaheadDays) || 30,
        });
        res.json({ metrics });
    }));

    // GET /vehicles/:id/timeline - Línea de tiempo unificada
    app.get(`${prefix}/vehicles/:id/timeline`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const vehicle = await Vehicle.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Vehículo no encontrado');

        const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 50), 200);
        const timeline = await getVehicleTimeline(app, vehicle.id, limit);
        res.json({ items: timeline });
    }));

    // POST /vehicles/:id/pairing-code - Generar código de emparejamiento
    app.post(`${prefix}/vehicles/:id/pairing-code`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.write');

        const vehicle = await Vehicle.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        const code = generatePairingCode();
        const codeHash = await hashCode(code);
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 min

        const link = await app.models.VehicleLink.create({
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
        });
    }));
}

// ============================================================
// Funciones auxiliares
// ============================================================

async function getVehicleMetrics(app, orgId, vehicleId, { lookaheadKm = 1000, lookaheadDays = 30 } = {}) {
    const { FuelEntry, Expense, MaintenanceRecord, MaintenancePlan, Vehicle } = app.models;

    const vehicle = await Vehicle.findByPk(vehicleId);
    if (!vehicle) return null;

    // Totales por moneda
    const sumMoney = (model, field, where) => model.sum(field, { where: { ...where, org_id: orgId, vehicle_id: vehicleId, deleted_at: null } });

    const [fuelCents, expenseCents, maintenanceCents] = await Promise.all([
        sumMoney(app.models.FuelEntry, 'total_cents', {}),
        sumMoney(app.models.Expense, 'amount_cents', {}),
        sumMoney(app.models.MaintenanceRecord, 'total_cents', {}),
    ]);

    const currencies = [...new Set([
        ...(await app.models.FuelEntry.findAll({ attributes: ['currency'], where: { org_id: orgId, vehicle_id: vehicleId, deleted_at: null }, group: ['currency'] })).map(r => r.currency),
        ...(await app.models.Expense.findAll({ attributes: ['currency'], where: { org_id: orgId, vehicle_id: vehicleId, deleted_at: null }, group: ['currency'] })).map(r => r.currency),
        ...(await app.models.MaintenanceRecord.findAll({ attributes: ['currency'], where: { org_id: orgId, vehicle_id: vehicleId, deleted_at: null }, group: ['currency'] })).map(r => r.currency),
    ])].filter(Boolean);

    const totals = [];
    for (const curr of currencies) {
        const fuelC = await app.models.FuelEntry.sum('total_cents', { where: { org_id: orgId, vehicle_id: vehicleId, currency: curr, deleted_at: null } }) || 0;
        const expC = await app.models.Expense.sum('amount_cents', { where: { org_id: orgId, vehicle_id: vehicleId, currency: curr, deleted_at: null } }) || 0;
        const maintC = await app.models.MaintenanceRecord.sum('total_cents', { where: { org_id: orgId, vehicle_id: vehicleId, currency: curr, deleted_at: null } }) || 0;
        totals.push({ currency: curr, fuelCents: fuelC, expenseCents: expC, maintenanceCents: maintC });
    }

    // Consumo (entre llenados completos)
    const fulls = await app.models.FuelEntry.findAll({
        where: { org_id: orgId, vehicle_id: vehicleId, is_full: true, deleted_at: null },
        order: [['filled_at', 'ASC']],
        attributes: ['filled_at', 'odometer_m', 'volume_ml'],
    });

    let consumption = null;
    if (fulls.length >= 2) {
        const first = fulls[0];
        const last = fulls[fulls.length - 1];
        const distanceM = Number(last.odometer_m) - Number(first.odometer_m);
        const volumeAfterFirstMl = await app.models.FuelEntry.sum('volume_ml', {
            where: {
                org_id: orgId, vehicle_id: vehicleId, is_full: true, deleted_at: null,
                [Op.or]: [
                    { filled_at: { [Op.gt]: first.filled_at } },
                    { [Op.and]: [{ filled_at: first.filled_at }, { odometer_m: { [Op.gt]: first.odometer_m } }] },
                ],
            },
        });
        if (distanceM > 0 && volumeAfterFirstMl > 0) {
            consumption = { distanceM, volumeMl: volumeAfterFirstMl, litersPer100km: (volumeAfterFirstMl / 1000) / (distanceM / 100000) };
        }
    }

    // Próximos mantenimientos
    const nowMs = Date.now();
    const horizonMs = nowMs + lookaheadDays * 24 * 3600 * 1000;
    const plans = await MaintenancePlan.findAll({
        where: { org_id: orgId, vehicle_id: vehicleId, active: true, deleted_at: null },
        include: [{ model: app.models.MaintenanceType, as: 'maintenanceType', attributes: ['id', 'name'] }],
    });

    const upcoming = plans.filter(p => {
        if (p.next_due_m && vehicle.odometer_current_m && p.next_due_m <= vehicle.odometer_current_m + lookaheadKm) return true;
        if (p.next_due_at && new Date(p.next_due_at).getTime() <= horizonMs) return true;
        return false;
    }).map(p => ({
        id: p.id,
        maintenanceTypeId: p.maintenance_type_id,
        maintenanceTypeName: p.maintenanceType?.name,
        nextDueM: p.next_due_m,
        nextDueAt: p.next_due_at,
    }));

    return {
        totals,
        fuel: { count: await app.models.FuelEntry.count({ where: { org_id: orgId, vehicle_id: vehicleId, deleted_at: null } }), consumption },
        expenseCount: await app.models.Expense.count({ where: { org_id: orgId, vehicle_id: vehicleId, deleted_at: null } }),
        maintenanceCount: await app.models.MaintenanceRecord.count({ where: { org_id: orgId, vehicle_id: vehicleId, deleted_at: null } }),
        upcoming,
    };
}

async function getVehicleTimeline(app, vehicleId, limit = 50) {
    const { FuelEntry, Expense, MaintenanceRecord, DtcEvent, Anomaly, Recording } = app.models;

    const [fuel, expenses, maintenance, dtc, anomalies, recordings] = await Promise.all([
        app.models.FuelEntry.findAll({ where: { vehicle_id: vehicleId, deleted_at: null }, order: [['filled_at', 'DESC']], limit, attributes: ['id', 'filled_at', 'odometer_m', 'volume_ml', 'total_cents', 'currency', 'is_full', 'station'] }),
        app.models.Expense.findAll({ where: { vehicle_id: vehicleId, deleted_at: null }, order: [['incurred_at', 'DESC']], limit, attributes: ['id', 'incurred_at', 'odometer_m', 'amount_cents', 'currency', 'category', 'vendor'] }),
        app.models.MaintenanceRecord.findAll({ where: { vehicle_id: vehicleId, deleted_at: null }, order: [['performed_at', 'DESC']], limit, attributes: ['id', 'performed_at', 'odometer_m', 'total_cents', 'currency', 'vendor', 'maintenance_type_id'] }),
        app.models.DtcEvent.findAll({ where: { vehicle_id: vehicleId, deleted_at: null }, order: [['read_at', 'DESC']], limit, attributes: ['id', 'read_at', 'source', 'codes_json', 'mil_status', 'cleared'] }),
        app.models.Anomaly.findAll({ where: { vehicle_id: vehicleId, deleted_at: null }, order: [['detected_at', 'DESC']], limit, attributes: ['id', 'detected_at', 'kind', 'severity', 'status'] }),
        app.models.Recording.findAll({ where: { vehicle_id: vehicleId, deleted_at: null }, order: [['started_at', 'DESC']], limit, attributes: ['id', 'started_at', 'ended_at', 'source', 'sample_count', 'status', 'expires_at'] }),
    ]);

    const items = [
        ...fuel.map(f => ({ type: 'fuel_entry', id: f.id, at: f.filled_at, data: f.toJSON() })),
        ...expenses.map(e => ({ type: 'expense', id: e.id, at: e.incurred_at, data: e.toJSON() })),
        ...maintenance.map(m => ({ type: 'maintenance_record', id: m.id, at: m.performed_at, data: m.toJSON() })),
        ...dtc.map(d => ({ type: 'dtc_event', id: d.id, at: d.read_at, data: d.toJSON() })),
        ...anomalies.map(a => ({ type: 'anomaly', id: a.id, at: a.detected_at, data: a.toJSON() })),
        ...recordings.map(r => ({ type: 'recording', id: r.id, at: r.started_at, data: r.toJSON() })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, limit);

    return items;
}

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
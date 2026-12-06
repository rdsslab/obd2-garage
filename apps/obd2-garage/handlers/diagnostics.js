/**
 * Handlers de diagnóstico: DTC, anomalías, grabaciones.
 */
import { asyncHandler, resolveOrgId, requireCapability, canAccessVehicle, generateId, nowIso, audit, badRequest, notFound, conflict, paginate } from './utils.js';
import { Op } from 'sequelize';

export function registerDiagnosticsHandlers(app, prefix) {
    const { Vehicle, DtcEvent, Anomaly, Recording, RecordingChunk } = app.models;

    // ============================================================
    // DTC EVENTS
    // ============================================================

    // GET /dtc-events
    app.get(`${prefix}/dtc-events`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = await buildDiagFilters(req, membership, { Vehicle: app.models.Vehicle, Customer: app.models.Customer });
        where.org_id = orgId;
        where.deleted_at = null;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await DtcEvent.findAndCountAll({
            where, limit, offset, order: [['read_at', 'DESC']],
            include: [{ model: Vehicle, as: 'vehicle', attributes: ['id', 'plate'] }],
        });

        // Parsear codes_json
        const items = rows.map(r => ({
            ...r.toJSON(),
            codes: r.codes_json ? JSON.parse(r.codes_json) : [],
            freeze_frame: r.freeze_frame_json ? JSON.parse(r.freeze_frame_json) : null,
        }));

        res.json({ items, total: count, limit, offset });
    }));

    // POST /dtc-events
    app.post(`${prefix}/dtc-events`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'dtc.write');

        const body = req.body;
        if (!body.vehicleId || !body.readAt || !body.codes) {
            throw badRequest('vehicleId, readAt, codes son obligatorios');
        }

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        const event = await DtcEvent.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: body.vehicleId,
            read_at: body.readAt,
            source: body.source || 'shop',
            codes_json: JSON.stringify(body.codes),
            mil_status: body.milStatus ?? null,
            freeze_frame_json: body.freezeFrame ? JSON.stringify(body.freezeFrame) : null,
            cleared: body.cleared ?? false,
            notes: body.notes,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'dtc_event.create', entity: 'dtc_event', entityId: event.id, after: event.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ event });
    }));

    // GET /dtc-events/:id
    app.get(`${prefix}/dtc-events/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const event = await DtcEvent.findOne({
            where: { id: req.params.id, org_id: orgId, deleted_at: null },
            include: [{ model: Vehicle, as: 'vehicle', attributes: ['id', 'plate'] }],
        });
        if (!event) throw notFound('Evento DTC no encontrado');
        if (!await canAccessVehicle(membership, event.vehicle)) throw notFound('Evento DTC no encontrado');

        res.json({
            event: {
                ...event.toJSON(),
                codes: event.codes_json ? JSON.parse(event.codes_json) : [],
                freeze_frame: event.freeze_frame_json ? JSON.parse(event.freeze_frame_json) : null,
            },
        });
    }));

    // ============================================================
    // ANOMALÍAS
    // ============================================================

    // GET /anomalies
    app.get(`${prefix}/anomalies`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = await buildDiagFilters(req, membership, { Vehicle: app.models.Vehicle, Customer: app.models.Customer });
        where.org_id = orgId;
        where.deleted_at = null;
        if (req.query.status) where.status = req.query.status;
        if (req.query.severity) where.severity = req.query.severity;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await Anomaly.findAndCountAll({
            where, limit, offset, order: [['detected_at', 'DESC']],
            include: [{ model: Vehicle, as: 'vehicle', attributes: ['id', 'plate'] }],
        });

        const items = rows.map(r => ({
            ...r.toJSON(),
            payload: r.payload_json ? JSON.parse(r.payload_json) : null,
        }));

        res.json({ items, total: count, limit, offset });
    }));

    // POST /anomalies
    app.post(`${prefix}/anomalies`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'dtc.write'); // anomalías usan permiso dtc

        const body = req.body;
        if (!body.vehicleId || !body.detectedAt || !body.kind || !body.severity) {
            throw badRequest('vehicleId, detectedAt, kind, severity son obligatorios');
        }

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        const anomaly = await Anomaly.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: body.vehicleId,
            detected_at: body.detectedAt,
            kind: body.kind,
            severity: body.severity,
            payload_json: body.payload ? JSON.stringify(body.payload) : null,
            buffer_start_at: body.bufferStartAt || null,
            buffer_end_at: body.bufferEndAt || null,
            status: 'open',
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'anomaly.create', entity: 'anomaly', entityId: anomaly.id, after: anomaly.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ anomaly });
    }));

    // PATCH /anomalies/:id (ack/close)
    app.patch(`${prefix}/anomalies/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'dtc.write');

        const anomaly = await Anomaly.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!anomaly) throw notFound('Anomalía no encontrada');

        const allowed = ['status', 'notified_at'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }

        const before = anomaly.toJSON();
        await anomaly.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'anomaly.update', entity: 'anomaly', entityId: anomaly.id, before, after: anomaly.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ anomaly });
    }));

    // ============================================================
    // GRABACIONES
    // ============================================================

    // GET /recordings
    app.get(`${prefix}/recordings`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = await buildDiagFilters(req, membership, { Vehicle: app.models.Vehicle, Customer: app.models.Customer });
        where.org_id = orgId;
        where.deleted_at = null;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await Recording.findAndCountAll({
            where, limit, offset, order: [['started_at', 'DESC']],
            include: [{ model: Vehicle, as: 'vehicle', attributes: ['id', 'plate'] }],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // POST /recordings - Iniciar grabación
    app.post(`${prefix}/recordings`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'recording.write');

        const body = req.body;
        if (!body.vehicleId) throw badRequest('vehicleId es obligatorio');

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        const recording = await Recording.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: body.vehicleId,
            started_at: nowIso(),
            source: body.source || 'shop',
            status: 'recording',
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'recording.create', entity: 'recording', entityId: recording.id, after: recording.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ recording });
    }));

    // PATCH /recordings/:id - Detener grabación
    app.patch(`${prefix}/recordings/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'recording.write');

        const recording = await Recording.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!recording) throw notFound('Grabación no encontrada');
        if (recording.status !== 'recording') throw badRequest('La grabación no está en curso');

        const updates = { status: 'completed', ended_at: nowIso() };
        const before = recording.toJSON();
        await recording.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'recording.stop', entity: 'recording', entityId: recording.id, before, after: recording.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ recording });
    }));

    // POST /recordings/:id/chunks - Subir bloque de grabación
    app.post(`${prefix}/recordings/:id/chunks`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'recording.write');

        const recording = await Recording.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!recording) throw notFound('Grabación no encontrada');
        if (recording.status !== 'recording') throw badRequest('La grabación no está en curso');

        const body = req.body;
        if (!body.data || !body.seq) throw badRequest('data y seq son obligatorios');

        const chunk = await RecordingChunk.create({
            id: generateId(),
            recording_id: recording.id,
            seq: body.seq,
            started_at: body.startedAt || null,
            ended_at: body.endedAt || null,
            sample_count: body.sampleCount || 0,
            encoding: body.encoding || 'jsonl',
            data: body.data,
            size_bytes: Buffer.byteLength(body.data, 'utf8'),
            sha256: body.sha256 || null,
        });

        // Actualizar sample_count de la grabación
        await recording.increment('sample_count', { by: body.sampleCount || 0 });

        res.status(201).json({ chunk });
    }));

    // GET /recordings/:id/chunks/:seq - Descargar bloque
    app.get(`${prefix}/recordings/:id/chunks/:seq`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const chunk = await RecordingChunk.findOne({
            where: { recording_id: req.params.id, seq: parseInt(req.params.seq) },
            include: [{ model: Recording, as: 'recording', where: { org_id: orgId, deleted_at: null }, required: true }],
        });
        if (!chunk) throw notFound('Bloque no encontrado');

        res.set('Content-Type', 'application/jsonl; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="chunk-${chunk.seq}.jsonl"`);
        res.send(chunk.data);
    }));
}

// ============================================================
// Filtros compartidos para diagnóstico
// ============================================================

async function buildDiagFilters(req, membership, { Vehicle, Customer }) {
    const where = {};
    if (req.query.vehicle) where.vehicle_id = req.query.vehicle;
    if (req.query.from) where[req.query.dateField || 'created_at'] = { [Op.gte]: new Date(req.query.from) };
    if (req.query.to) where[req.query.dateField || 'created_at'] = { ...where[req.query.dateField || 'created_at'], [Op.lte]: new Date(req.query.to) };
    if (membership.role === 'customer') {
        const customer = await Customer.findOne({ where: { user_id: membership.user_id, deleted_at: null } });
        if (!customer) return { vehicle_id: null };
        where.vehicle_id = { [Op.in]: (await Vehicle.findAll({ where: { customer_id: customer.id, deleted_at: null } })).map(v => v.id) };
    }
    return where;
}
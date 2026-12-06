/**
 * Handlers de adjuntos: subida base64, lista, descarga binaria, borrado.
 */
import { asyncHandler, resolveOrgId, requireCapability, canAccessVehicle, generateId, nowIso, audit, badRequest, notFound, conflict, paginate } from './utils.js';
import { Op } from 'sequelize';
import crypto from 'crypto';

const MIME_EXT = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif',
    'application/pdf': 'pdf',
};
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 16;
const KINDS = ['photo', 'invoice', 'document', 'other'];

const ENTITY_LOADERS = {
    vehicle: null,
    fuel_entry: (models, orgId, id) => models.FuelEntry.findOne({ where: { id, org_id: orgId, deleted_at: null } }),
    expense: (models, orgId, id) => models.Expense.findOne({ where: { id, org_id: orgId, deleted_at: null } }),
    maintenance_plan: (models, orgId, id) => models.MaintenancePlan.findOne({ where: { id, org_id: orgId, deleted_at: null } }),
    maintenance_record: (models, orgId, id) => models.MaintenanceRecord.findOne({ where: { id, org_id: orgId, deleted_at: null } }),
    dtc_event: (models, orgId, id) => models.DtcEvent.findOne({ where: { id, org_id: orgId, deleted_at: null } }),
    anomaly: (models, orgId, id) => models.Anomaly.findOne({ where: { id, org_id: orgId, deleted_at: null } }),
    recording: (models, orgId, id) => models.Recording.findOne({ where: { id, org_id: orgId, deleted_at: null } }),
};

export function registerAttachmentHandlers(app, prefix) {
    const { Vehicle, Attachment } = app.models;

    // GET /attachments - Lista metadatos (sin BLOB)
    app.get(`${prefix}/attachments`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const where = { org_id: orgId, deleted_at: null };
        if (req.query.vehicle) where.vehicle_id = req.query.vehicle;
        if (req.query.entity) where.entity = req.query.entity;
        if (req.query.entityId) where.entity_id = req.query.entityId;
        if (req.query.kind) where.kind = req.query.kind;

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await Attachment.findAndCountAll({
            where, limit, offset, order: [['created_at', 'DESC']],
            attributes: { exclude: ['data'] }, // NO devolver BLOB en lista
            include: [{ model: Vehicle, as: 'vehicle', attributes: ['id', 'plate'] }],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // GET /attachments/:id - Descarga binaria
    app.get(`${prefix}/attachments/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const attachment = await Attachment.findOne({
            where: { id: req.params.id, org_id: orgId, deleted_at: null },
        });
        if (!attachment) throw notFound('Adjunto no encontrado');

        const vehicle = await Vehicle.findByPk(attachment.vehicle_id);
        if (!await canAccessVehicle(membership, vehicle)) throw notFound('Adjunto no encontrado');

        const ext = MIME_EXT[attachment.mime] || 'bin';
        const filename = `${attachment.entity}-${attachment.id}.${ext}`;

        res.set('Content-Type', attachment.mime);
        res.set('Content-Length', attachment.size_bytes);
        res.set('Content-Disposition', `inline; filename="${filename}"`);
        res.set('X-Content-Type-Options', 'nosniff');
        res.send(attachment.data);
    }));

    // POST /attachments - Subir base64
    app.post(`${prefix}/attachments`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'attachment.write');

        const body = req.body;
        if (!body.vehicleId) throw badRequest('vehicleId es obligatorio');
        if (!body.data) throw badRequest('data (base64) es obligatorio');
        if (!body.mime) throw badRequest('mime es obligatorio');

        const vehicle = await Vehicle.findOne({ where: { id: body.vehicleId, org_id: orgId, deleted_at: null } });
        if (!vehicle) throw notFound('Vehículo no encontrado');

        // Validar entidad
        const entity = body.entity || 'vehicle';
        if (!ENTITY_LOADERS[entity]) throw badRequest('entity no soportada');

        const entityId = body.entityId || (entity === 'vehicle' ? vehicle.id : null);
        if (entity !== 'vehicle' && !entityId) throw badRequest('entityId es obligatorio para esta entidad');

        // Verificar que la entidad pertenece al vehículo
        if (entity !== 'vehicle') {
            const record = await ENTITY_LOADERS[entity](app.models, orgId, entityId);
            if (!record || record.vehicle_id !== vehicle.id) {
                throw badRequest('La entidad no existe en este vehículo');
            }
        }

        // Decodificar base64
        const clean = body.data.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
        if (clean.length > MAX_BASE64_CHARS) throw badRequest('El adjunto supera 5 MB');
        if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
            throw badRequest('data no es base64 válido');
        }
        const bytes = Buffer.from(clean, 'base64');
        if (!bytes.length) throw badRequest('El adjunto está vacío');
        if (bytes.length > MAX_ATTACHMENT_BYTES) throw badRequest('El adjunto supera 5 MB');

        // Validar MIME
        const mime = body.mime.toLowerCase();
        if (!MIME_EXT[mime]) throw badRequest('Formato no permitido');

        // Verificar SHA256 si se proporciona
        const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        if (body.sha256 && body.sha256.toLowerCase() !== sha256) {
            throw badRequest('sha256 no coincide con el contenido');
        }

        const kind = body.kind || 'photo';
        if (!KINDS.includes(kind)) throw badRequest('kind inválido');

        const attachment = await Attachment.create({
            id: generateId(),
            org_id: orgId,
            vehicle_id: vehicle.id,
            entity,
            entity_id: entityId,
            kind,
            mime,
            size_bytes: bytes.length,
            sha256,
            data: bytes,
            created_by: req.openfusionapi.user.admin.iduser,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'attachment.create', entity: 'attachment', entityId: attachment.id,
            after: { vehicleId: vehicle.id, entity, entityId, kind, mime, sizeBytes: attachment.size_bytes, sha256 },
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ attachment });
    }));

    // DELETE /attachments/:id - Borrar (solo autor/owner/admin)
    app.delete(`${prefix}/attachments/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'attachment.write');

        const attachment = await Attachment.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!attachment) throw notFound('Adjunto no encontrado');

        // Solo autor o admin/owner
        if (!['owner', 'admin'].includes(membership.role) && attachment.created_by !== req.openfusionapi.user.admin.iduser) {
            throw forbidden('Solo el autor o un admin pueden borrar el adjunto');
        }

        const before = attachment.toJSON();
        await attachment.destroy();

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'attachment.delete', entity: 'attachment', entityId: attachment.id, before,
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ deleted: true, id: attachment.id });
    }));
}
/**
 * Handlers de sincronización: push/pull, cursor, conflictos.
 * Implementa el contrato de sincronización (docs §7).
 */
import { asyncHandler, resolveOrgId, requireCapability, generateId, nowIso, audit, badRequest, notFound, conflict } from './utils.js';
import { Op } from 'sequelize';

const SYNC_ENTITIES = new Set([
    'vehicle', 'customer', 'fuel_entry', 'expense',
    'maintenance_plan', 'maintenance_record',
    'dtc_event', 'anomaly', 'recording',
    'attachment', 'reminder',
]);

const ENTITY_SPECS = {
    vehicle: { load: 'Vehicle', create: 'Vehicle', update: 'Vehicle', delete: 'Vehicle', primary: 'id', rev: 'rev' },
    customer: { load: 'Customer', create: 'Customer', update: 'Customer', delete: 'Customer', primary: 'id', rev: 'rev' },
    fuel_entry: { load: 'FuelEntry', create: 'FuelEntry', update: 'FuelEntry', delete: 'FuelEntry', primary: 'id', rev: 'rev' },
    expense: { load: 'Expense', create: 'Expense', update: 'Expense', delete: 'Expense', primary: 'id', rev: 'rev' },
    maintenance_plan: { load: 'MaintenancePlan', create: 'MaintenancePlan', update: 'MaintenancePlan', delete: 'MaintenancePlan', primary: 'id', rev: 'rev' },
    maintenance_record: { load: 'MaintenanceRecord', create: 'MaintenanceRecord', update: 'MaintenanceRecord', delete: 'MaintenanceRecord', primary: 'id', rev: 'rev' },
    dtc_event: { load: 'DtcEvent', create: 'DtcEvent', update: 'DtcEvent', delete: 'DtcEvent', primary: 'id', rev: 'rev' },
    anomaly: { load: 'Anomaly', create: 'Anomaly', update: 'Anomaly', delete: 'Anomaly', primary: 'id', rev: 'rev' },
    recording: { load: 'Recording', create: 'Recording', update: 'Recording', delete: 'Recording', primary: 'id', rev: 'rev' },
    attachment: { load: 'Attachment', create: 'Attachment', update: 'Attachment', delete: 'Attachment', primary: 'id', rev: 'rev' },
    reminder: { load: 'Reminder', create: 'Reminder', update: 'Reminder', delete: 'Reminder', primary: 'id', rev: 'rev' },
};

export function registerSyncHandlers(app, prefix) {
    const { SyncOperation, ChangeLog } = app.models;

    // POST /sync/push - Empujar cambios desde cliente
    app.post(`${prefix}/sync/push`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        const { baseRev, changes, deviceId } = req.body;
        if (!Array.isArray(changes)) throw badRequest('changes debe ser array');
        if (typeof baseRev !== 'number' || baseRev < 0) throw badRequest('baseRev es obligatorio y debe ser >= 0');

        // Verificar límite de lote (500 ops / 5 MB aprox)
        if (changes.length > 500) throw badRequest('Máximo 500 operaciones por lote');

        const results = [];
        const errors = [];

        await app.sequelize.transaction(async (t) => {
            // Verificar baseRev contra change_log
            const currentRev = await getCurrentRev(app, orgId);
            if (baseRev !== currentRev) {
                // Conflicto: devolver cambios del servidor desde baseRev
                const serverChanges = await ChangeLog.findAll({
                    where: { org_id: orgId, seq: { [Op.gt]: baseRev } },
                    order: [['seq', 'ASC']],
                    limit: 500,
                });
                throw conflict('base_rev desactualizada', { serverRev: currentRev, changes: serverChanges.map(c => c.toJSON()) });
            }

            for (const change of changes) {
                const { opId, entity, op, id, data, rev } = change;
                if (!SYNC_ENTITIES.has(entity)) {
                    errors.push({ opId, entity, id, reason: 'entidad no sincronizable' });
                    continue;
                }

                try {
                    const spec = ENTITY_SPECS[entity];
                    const Model = app.models[spec.load];
                    const result = await applyChange(app, orgId, spec, change, t);
                    results.push({ opId, entity, id: result.id, status: 'accepted', rev: result.rev });
                } catch (err) {
                    errors.push({ opId, entity, id, reason: err.message });
                }
            }

            // Registrar sync_operation
            await app.models.SyncOperation.create({
                id: generateId(),
                org_id: orgId,
                device_id: deviceId,
                op_id: req.body.opId || generateId(),
                entity: 'batch',
                entity_id: 'sync',
                result: errors.length ? 'rejected' : 'accepted',
            }, { transaction: t });
        });

        res.json({ results, errors, serverRev: await getCurrentRev(app, orgId) });
    }));

    // GET /sync/pull - Obtener cambios desde cursor
    app.get(`${prefix}/sync/pull`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'vehicle.read');

        const cursor = parseInt(req.query.cursor) || 0;
        const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 500), 1000);
        const entity = req.query.entity;

        const where = { org_id: req.openfusionapi.user.admin.iduser, seq: { [Op.gt]: cursor } };
        if (entity) where.entity = entity;

        const changes = await app.models.ChangeLog.findAll({
            where, limit, order: [['seq', 'ASC']],
        });

        const items = changes.map(c => ({
            seq: c.seq,
            entity: c.entity,
            entity_id: c.entity_id,
            op: c.op,
            rev: c.rev,
            data: c.data ? JSON.parse(c.data) : null,
        }));

        const serverRev = await getCurrentRev(app, req.openfusionapi.user.admin.iduser);
        res.json({ items, cursor: changes.length ? changes[changes.length - 1].seq : cursor, serverRev });
    }));

    // GET /sync/status - Estado de sincronización
    app.get(`${prefix}/sync/status`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const serverRev = await getCurrentRev(app, orgId);
        const pendingOps = await app.models.SyncOperation.count({ where: { org_id: orgId, result: 'pending' } });
        res.json({ serverRev, pendingOps });
    }));
}

// ============================================================
// Funciones auxiliares
// ============================================================

async function getCurrentRev(app, orgId) {
    const last = await app.models.ChangeLog.findOne({
        where: { org_id: orgId },
        order: [['seq', 'DESC']],
        attributes: ['seq'],
    });
    return last?.seq || 0;
}

async function applyChange(app, orgId, spec, change, transaction) {
    const { opId, entity, op, id, data, rev } = change;
    const Model = app.models[spec.load];
    const pk = spec.primary;
    const revField = spec.rev;

    if (op === 'upsert') {
        const existing = await Model.findOne({ where: { [pk]: id, org_id: orgId, deleted_at: null }, transaction });
        if (existing) {
            // Verificar rev para conflicto
            if (rev !== undefined && existing[revField] !== rev) {
                throw new Error(`rev conflict: expected ${existing[revField]}, got ${rev}`);
            }
            const updates = { ...data, [revField]: existing[revField] + 1 };
            delete updates.id; // no cambiar PK
            delete updates.org_id;
            delete updates.created_by;
            delete updates.created_at;
            await existing.update(updates, { transaction });
            await logChange(app, orgId, spec, 'upsert', existing, transaction);
            return { id: existing[pk], rev: existing[revField] };
        } else {
            const created = await Model.create({ [pk]: id, org_id: orgId, ...data, [revField]: 1, created_by: data.created_by || null }, { transaction });
            await logChange(app, orgId, spec, 'upsert', created, transaction);
            return { id: created[pk], rev: 1 };
        }
    } else if (op === 'delete') {
        const existing = await Model.findOne({ where: { [pk]: id, org_id: orgId, deleted_at: null }, transaction });
        if (!existing) return { id, rev: existing?.[revField] || 0 }; // idempotente
        if (rev !== undefined && existing[revField] !== rev) {
            throw new Error(`rev conflict: expected ${existing[revField]}, got ${rev}`);
        }
        await existing.update({ deleted_at: new Date().toISOString(), [revField]: existing[revField] + 1 }, { transaction });
        await logChange(app, orgId, spec, 'delete', existing, transaction);
        return { id, rev: existing[revField] + 1 };
    } else {
        throw new Error(`op inválida: ${op}`);
    }
}

async function logChange(app, orgId, spec, op, record, transaction) {
    await app.models.ChangeLog.create({
        seq: null, // autoincrement
        org_id: orgId,
        entity: spec.load,
        entity_id: record[spec.primary],
        op,
        rev: record[spec.rev],
        actor_user_id: null, // se rellena desde contexto si hace falta
        changed_at: new Date(),
    }, { transaction });
}
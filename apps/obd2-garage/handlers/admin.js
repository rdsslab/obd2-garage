/**
 * Handlers de administración: auditoría, purga, salud, uso.
 * Solo owner/admin.
 */
import { asyncHandler, resolveOrgId, requireCapability, generateId, nowIso, audit, badRequest, notFound, conflict, paginate } from './utils.js';
import { Op } from 'sequelize';

export function registerAdminHandlers(app, prefix) {
    const { AuditEvent, Organization, Membership, Vehicle, Location, FuelEntry, Expense, MaintenanceRecord, MaintenancePlan, DtcEvent, Anomaly, Recording, Attachment, Reminder, Notification, Plan, Subscription, UsageCounter } = app.models;

    // GET /admin/audit - Auditoría
    app.get(`${prefix}/admin/audit`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        const where = { org_id: orgId };
        if (req.query.entity) where.entity = req.query.entity;
        if (req.query.entityId) where.entity_id = req.query.entityId;
        if (req.query.action) where.action = req.query.action;
        if (req.query.from) where.created_at = { [Op.gte]: new Date(req.query.from) };
        if (req.query.to) where.created_at = { ...where.created_at, [Op.lte]: new Date(req.query.to) };

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await AuditEvent.findAndCountAll({
            where, limit, offset, order: [['created_at', 'DESC']],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // POST /admin/retention/purge - Purga de retención (metadatos de sync)
    app.post(`${prefix}/admin/retention/purge`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo owner/admin');

        let before;
        if (req.body.before) {
            const parsed = Date.parse(req.body.before);
            if (!Number.isFinite(parsed)) throw badRequest('before debe ser fecha ISO');
            before = new Date(parsed).toISOString();
        } else if (Number.isFinite(req.body.days)) {
            if (req.body.days < 180) throw badRequest('Los tombstones se conservan al menos 180 días');
            before = new Date(Date.now() - req.body.days * 24 * 3600 * 1000).toISOString();
        } else {
            throw badRequest('Indica days (≥180) o before (ISO)');
        }

        const dryRun = req.body.dryRun === true;
        const batchSize = Math.max(1, Math.min(parseInt(req.body.batchSize) || 1000, 10000));

        const result = await purgeRetention(app, orgId, { before, batchSize, dryRun });

        if (!dryRun) {
            await audit({ AuditEvent }, {
                orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
                action: 'admin.purge', entity: 'retention', entityId: orgId, after: { before, ...result },
                ip: req.ip, userAgent: req.get('user-agent'),
            });
        }

        res.json({ dryRun, before, ...result });
    }));

    // POST /admin/business-data/purge - Purga de datos de negocio por fechas
    app.post(`${prefix}/admin/business-data/purge`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo owner/admin');

        let from, to;
        if (req.body.from) {
            const parsed = Date.parse(req.body.from);
            if (!Number.isFinite(parsed)) throw badRequest('from debe ser fecha ISO');
            from = new Date(parsed).toISOString().slice(0, 10);
        }
        if (req.body.to) {
            const parsed = Date.parse(req.body.to);
            if (!Number.isFinite(parsed)) throw badRequest('to debe ser fecha ISO');
            to = new Date(parsed).toISOString().slice(0, 10);
        }
        if (!from && !to) throw badRequest('Indica from y/o to');

        const dryRun = req.body.dryRun === true;
        const batchSize = Math.max(1, Math.min(parseInt(req.body.batchSize) || 1000, 10000));

        const result = await purgeBusinessData(app, orgId, { from, to, batchSize, dryRun });

        if (!dryRun) {
            await audit({ AuditEvent }, {
                orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
                action: 'admin.purge', entity: 'business_data', entityId: orgId, after: { from, to, ...result },
                ip: req.ip, userAgent: req.get('user-agent'),
            });
        }

        res.json({ dryRun, from, to, batchSize, ...result });
    }));

    // GET /admin/health - Salud del sistema
    app.get(`${prefix}/admin/health`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        // Verificar DB
        let dbOk = false;
        try {
            await app.sequelize.authenticate();
            dbOk = true;
        } catch {}

        const stats = await getOrgStats(app, req.openfusionapi.user.admin.iduser);
        const sub = await Subscription.findOne({ where: { org_id: req.openfusionapi.user.admin.iduser, status: ['active', 'trial', 'past_due'] } });
        const plan = sub?.plan ? (typeof sub.plan.limits_json === 'string' ? JSON.parse(sub.plan.limits_json) : sub.plan.limits_json) : {};

        // Stats de notificaciones
        const notifStats = await Notification.findAll({
            where: { org_id: req.openfusionapi.user.admin.iduser },
            attributes: ['status', [app.sequelize.fn('COUNT', '*'), 'count']],
            group: ['status'],
            raw: true,
        });

        res.json({
            status: 'ok',
            schema: 9,
            db: dbOk,
            stats,
            subscription: sub ? { status: sub.status, plan: sub.plan_code } : null,
            planLimits: plan,
            notifications: notifStats.reduce((acc, s) => { acc[s.status] = parseInt(s.count); return acc; }, {}),
        });
    }));

    // POST /admin/schema/apply - Aplicar migraciones (idempotente)
    app.post(`${prefix}/admin/schema/apply`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (membership.role !== 'owner') throw forbidden('Solo owner');

        // En OpenFusionAPI, las migraciones se aplican via CLI o dashboard
        // Aquí solo reportamos estado
        const applied = await app.sequelize.query('SELECT version FROM schema_migration ORDER BY version', { type: 'SELECT' });
        res.json({ applied: applied[0]?.map(r => r.version) || [] });
    }));
}

// ============================================================
// Purga de retención (metadatos de sincronización)
// ============================================================

async function purgeRetention(app, orgId, { before, batchSize, dryRun }) {
    const cutoff = before;
    const batch = batchSize;

    const purgeTable = async (table, whereClause, values) => {
        if (dryRun) {
            const count = await app.sequelize.query(`SELECT COUNT(*) as n FROM ${table} WHERE ${whereClause}`, {
                replacements: values, type: 'SELECT', plain: true,
            });
            return parseInt(count.n);
        }
        let total = 0;
        for (;;) {
            const ids = await app.sequelize.query(
                `SELECT ${table === 'change_log' ? 'seq' : 'id'} AS pk FROM ${table} WHERE ${whereClause} LIMIT ?`,
                { replacements: [...values, batch], type: 'SELECT' }
            );
            const pkColumn = table === 'change_log' ? 'seq' : 'id';
            const pks = ids[0].map(r => r[pkColumn]);
            if (!pks.length) break;
            const marks = pks.map(() => '?').join(',');
            await app.sequelize.query(`DELETE FROM ${table} WHERE ${pkColumn} IN (${marks})`, { replacements: pks });
            total += pks.length;
            if (pks.length < batch) break;
        }
        return total;
    };

    // change_log: proteger último upsert por entidad
    const changeStale = `org_id = ? AND created_at < ? AND seq NOT IN (
        SELECT m.seq FROM change_log m
        WHERE m.org_id = ? AND m.op = 'upsert'
          AND m.seq = (
              SELECT MAX(g.seq) FROM change_log g
              WHERE g.org_id = m.org_id AND g.entity = m.entity
                AND g.entity_id IS NOT DISTINCT FROM m.entity_id
          )
    )`;

    return {
        changeLog: await purgeTable('change_log', changeStale, [orgId, cutoff, orgId]),
        syncOperations: await purgeTable('sync_operation', 'org_id = ? AND created_at < ?', [orgId, cutoff]),
        auditEvents: await purgeTable('audit_event', 'org_id = ? AND created_at < ?', [orgId, cutoff]),
    };
}

// ============================================================
// Purga de datos de negocio
// ============================================================

async function purgeBusinessData(app, orgId, { from, to, batchSize, dryRun }) {
    const batch = Math.max(1, Math.min(batchSize, 10000));

    const dateClause = [];
    const dateValues = [];
    if (from) { dateClause.push('date(?) <= date(COALESCE(filled_at, incurred_at, performed_at, created_at, read_at, detected_at, started_at, created_at))'); dateValues.push(from); }
    if (to) { dateClause.push('date(COALESCE(filled_at, incurred_at, performed_at, created_at, read_at, detected_at, started_at, created_at)) <= date(?)'); dateValues.push(to); }
    const whereDate = dateClause.length ? `AND ${dateClause.join(' AND ')}` : '';

    const purgeTable = async (table, dateCol, extraWhere = '') => {
        const where = `org_id = ? ${whereDate} ${extraWhere}`.trim();
        const vals = [orgId, ...dateValues];
        if (dryRun) {
            const count = await app.sequelize.query(`SELECT COUNT(*) as n FROM ${table} WHERE ${where}`, { replacements: vals, type: 'SELECT', plain: true });
            return parseInt(count.n);
        }
        let total = 0;
        for (;;) {
            const ids = await app.sequelize.query(`SELECT id FROM ${table} WHERE ${where} LIMIT ?`, { replacements: [...vals, batch], type: 'SELECT' });
            const pks = ids[0].map(r => r.id);
            if (!pks.length) break;
            const marks = pks.map(() => '?').join(',');
            await app.sequelize.query(`DELETE FROM ${table} WHERE id IN (${marks})`, { replacements: pks });
            total += pks.length;
            if (pks.length < batch) break;
        }
        return total;
    };

    // recording_chunk: cascada manual
    const recIds = await app.sequelize.query(
        `SELECT id FROM recording WHERE org_id = ? ${whereDate}`,
        { replacements: [orgId, ...dateValues], type: 'SELECT' }
    );
    const recordingIds = recIds[0].map(r => r.id);

    return {
        fuel: await purgeTable('fuel_entry', 'filled_at'),
        expense: await purgeTable('expense', 'incurred_at'),
        maintenanceRecord: await purgeTable('maintenance_record', 'performed_at'),
        maintenancePlan: await purgeTable('maintenance_plan', 'created_at', 'AND active = 0'),
        dtcEvent: await purgeTable('dtc_event', 'read_at'),
        anomaly: await purgeTable('anomaly', 'detected_at'),
        recording: await purgeTable('recording', 'started_at'),
        attachment: await purgeTable('attachment', 'created_at'),
        reminder: await purgeTable('reminder', 'due_at'),
        notification: await purgeTable('notification', 'created_at', 'AND org_id IS NOT NULL'),
    };
}

async function getOrgStats(app, orgId) {
    const vehicles = await Vehicle.count({ where: { org_id: orgId, deleted_at: null } });
    const users = await Membership.count({ where: { org_id: orgId, status: 'active' } });
    const locations = await Location.count({ where: { org_id: orgId, deleted_at: null } });
    const storage = await Attachment.sum('size_bytes', { where: { org_id: orgId, deleted_at: null } }) || 0;
    return { vehicles, users, locations, storageBytes: storage };
}
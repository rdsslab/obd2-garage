/**
 * Handlers de notificaciones: cola, test SMTP, retry.
 * Solo admin.
 */
import { asyncHandler, resolveOrgId, requireCapability, generateId, nowIso, audit, badRequest, notFound, conflict, paginate } from './utils.js';
import { Op } from 'sequelize';

const TEMPLATES = ['maintenance-due', 'maintenance-overdue', 'custom', 'test'];

export function registerNotificationHandlers(app, prefix) {
    const { Notification } = app.models;

    // GET /notifications - Listar (admin)
    app.get(`${prefix}/notifications`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        const where = { org_id: orgId };
        if (req.query.status) where.status = req.query.status;
        if (req.query.template) where.template = req.query.template;
        if (req.query.from) where.created_at = { [Op.gte]: new Date(req.query.from) };
        if (req.query.to) where.created_at = { ...where.created_at, [Op.lte]: new Date(req.query.to) };

        const { limit, offset } = paginate(req.query);
        const { count, rows } = await Notification.findAndCountAll({
            where, limit, offset, order: [['status', 'ASC'], ['next_attempt_at', 'ASC']],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // GET /notifications/:id
    app.get(`${prefix}/notifications/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        const notification = await Notification.findOne({ where: { id: req.params.id, org_id: orgId } });
        if (!notification) throw notFound('Notificación no encontrada');
        res.json({ notification });
    }));

    // POST /notifications/retry-failed - Reintentar fallidas (admin)
    app.post(`${prefix}/notifications/retry-failed`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        const failed = await Notification.findAll({ where: { org_id: orgId, status: 'failed' }, limit: 200 });
        let retried = 0;
        for (const n of failed) {
            await n.update({ status: 'queued', attempts: 0, next_attempt_at: null, error: null });
            retried++;
        }
        res.json({ retried });
    }));

    // POST /notifications/test - Probar SMTP (admin)
    app.post(`${prefix}/notifications/test`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        const body = req.body || {};
        const toEmail = body.toEmail || req.openfusionapi.user.admin.email;
        if (!toEmail || !toEmail.includes('@')) throw badRequest('toEmail inválido');

        const smtp = await getSmtpConfig(orgId, app);
        if (!smtp) throw badRequest('SMTP no configurado para este taller');

        const payload = { test: true, sentAt: nowIso(), from: smtp.from };
        const notification = await Notification.create({
            id: generateId(),
            org_id: orgId,
            to_email: toEmail,
            template: 'test',
            payload_json: JSON.stringify(payload),
        });

        try {
            await sendEmail(smtp, toEmail, 'Test SMTP - OBD2 Garage', buildTestHtml(payload));
            await notification.update({ status: 'sent', sent_at: nowIso(), error: null });
            await audit({ AuditEvent: app.models.AuditEvent }, {
                orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
                action: 'notification.test', entity: 'notification', entityId: notification.id,
                after: { toEmail, template: 'test' },
                ip: req.ip, userAgent: req.get('user-agent'),
            });
            res.json({ ok: true, notificationId: notification.id });
        } catch (err) {
            await notification.update({ status: 'failed', error: err.message });
            throw badRequest(`Error enviando test: ${err.message}`);
        }
    }));

    // POST /notifications - Crear notificación manual (admin)
    app.post(`${prefix}/notifications`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        const body = req.body;
        if (!body.toEmail || !body.template) throw badRequest('toEmail y template son obligatorios');
        if (!TEMPLATES.includes(body.template)) throw badRequest('template inválido');

        const notification = await Notification.create({
            id: generateId(),
            org_id: orgId,
            to_email: body.toEmail,
            template: body.template,
            payload_json: JSON.stringify(body.payload || {}),
        });

        res.status(201).json({ notification });
    }));
}

// ============================================================
// Helpers SMTP y Email
// ============================================================

async function getSmtpConfig(orgId, app) {
    const vars = await app.models.Organization.findByPk(orgId, { attributes: ['settings_json'] });
    if (vars?.settings_json?.SMTP_HOST && vars?.settings_json?.SMTP_PORT) {
        return {
            host: vars.settings_json.SMTP_HOST,
            port: parseInt(vars.settings_json.SMTP_PORT),
            secure: vars.settings_json.SMTP_SECURE === 'true',
            user: vars.settings_json.SMTP_USER || '',
            pass: vars.settings_json.SMTP_PASS || '',
            from: vars.settings_json.SMTP_FROM || `OBD2 Garage <noreply@${vars.settings_json.SMTP_HOST}>`,
        };
    }
    // Fallback a config global (variables de entorno del servidor)
    if (process.env.SMTP_HOST && process.env.SMTP_PORT) {
        return {
            host: process.env.SMTP_HOST,
            port: parseInt(process.env.SMTP_PORT),
            secure: process.env.SMTP_SECURE === 'true',
            user: process.env.SMTP_USER || '',
            pass: process.env.SMTP_PASS || '',
            from: process.env.SMTP_FROM || `OBD2 Garage <noreply@${process.env.SMTP_HOST}>`,
        };
    }
    return null;
}

async function sendEmail(smtp, to, subject, html) {
    const nodemailer = await import('nodemailer');
    const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    });
    await transporter.sendMail({ from: smtp.from, to, subject, html });
}

function buildTestHtml(payload) {
    return `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px">
        <h2>Test SMTP - OBD2 Garage</h2>
        <p>Si recibes este correo, la configuración SMTP funciona correctamente.</p>
        <pre style="background:#f2f6fa;padding:12px;border-radius:6px">${JSON.stringify(payload, null, 2)}</pre>
    </body></html>`;
}
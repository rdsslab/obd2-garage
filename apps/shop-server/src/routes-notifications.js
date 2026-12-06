/**
 * Cola de notificaciones (docs §8.9): endpoints de admin para probar SMTP
 * y gestionar la cola. El envío real lo hace el job `notification-dispatch`.
 */
import { uuidv7, MANAGEMENT_ROLES } from '@obd2/shop-core';
import { forbidden, notFound, badRequest } from './errors.js';
import { transaction } from './db.js';

const TEMPLATES = new Set(['maintenance-due', 'maintenance-overdue', 'custom', 'test']);

export function registerNotificationRoutes(router, { store, db, audit, config }) {
    // LISTAR (admin)
    router.add('GET', '/notifications', { scope: 'org', capability: 'admin' }, (ctx) => {
        if (!MANAGEMENT_ROLES.includes(ctx.role)) throw forbidden('Solo administradores');
        const filters = { status: ctx.query.get('status'), template: ctx.query.get('template') };
        if (ctx.query.get('from')) filters.from = ctx.query.get('from');
        if (ctx.query.get('to')) filters.to = ctx.query.get('to');
        const limit = Math.min(Math.max(1, Number(ctx.query.get('limit')) || 50), 200);
        const offset = Math.max(0, Number(ctx.query.get('offset')) || 0);
        return { items: store.listNotifications(ctx.orgId, { ...filters, limit, offset }) };
    });

    // OBTENER UNO (admin)
    router.add('GET', '/notifications/:id', { scope: 'org', capability: 'admin' }, (ctx) => {
        if (!MANAGEMENT_ROLES.includes(ctx.role)) throw forbidden('Solo administradores');
        const n = store.getNotification(ctx.orgId, ctx.params.id);
        if (!n) throw notFound('Notificación no encontrada');
        return { notification: n };
    });

    // REINTENTAR FALLIDAS (admin)
    router.add('POST', '/notifications/retry-failed', { scope: 'org', capability: 'admin' }, (ctx) => (
        transaction(db, () => {
            if (!MANAGEMENT_ROLES.includes(ctx.role)) throw forbidden('Solo administradores');
            const failed = store.listNotifications(ctx.orgId, { status: 'failed', limit: 200 });
            let retried = 0;
            for (const n of failed) {
                store.updateNotification(ctx.orgId, n.id, { status: 'queued', attempts: 0, nextAttemptAt: null, error: null });
                retried++;
            }
            return { retried };
        })
    ));

    // PROBAR SMTP (admin) - envía un correo de prueba inmediato
    router.add('POST', '/notifications/test', { scope: 'org', capability: 'admin' }, async (ctx) => {
        if (!MANAGEMENT_ROLES.includes(ctx.role)) throw forbidden('Solo administradores');
        const body = ctx.body ?? {};
        const toEmail = body.toEmail ?? ctx.email; // por defecto al usuario actual
        if (!toEmail || !toEmail.includes('@')) throw badRequest('toEmail inválido', { toEmail: 'email' });

        const smtp = await getSmtpConfig(ctx.orgId, store, db);
        if (!smtp) throw badRequest('SMTP no configurado para este taller', { smtp: 'no-configurado' });

        const payload = { test: true, sentAt: new Date().toISOString(), from: smtp.from };
        const notification = store.createNotification({
            id: uuidv7(),
            orgId: ctx.orgId,
            toEmail,
            template: 'test',
            payload,
        });

        try {
            await sendEmail(smtp, toEmail, 'Test SMTP - OBD2 Garage', buildTestHtml(payload));
            store.markNotificationSent(ctx.orgId, notification.id);
            return { ok: true, notificationId: notification.id };
        } catch (err) {
            store.markNotificationFailed(ctx.orgId, notification.id, err.message);
            throw badRequest(`Error enviando test: ${err.message}`);
        }
    });
}

/** Lee configuración SMTP de AppVars (org) o config global. */
async function getSmtpConfig(orgId, store, db) {
    // Primero AppVars del taller (preferencia del usuario)
    const vars = store.getAppVars ? store.getAppVars(orgId) : null;
    if (vars?.SMTP_HOST && vars?.SMTP_PORT) {
        return {
            host: vars.SMTP_HOST,
            port: Number(vars.SMTP_PORT),
            secure: vars.SMTP_SECURE === 'true' || vars.SMTP_SECURE === true,
            user: vars.SMTP_USER ?? '',
            pass: vars.SMTP_PASS ?? '',
            from: vars.SMTP_FROM ?? `OBD2 Garage <noreply@${vars.SMTP_HOST}>`,
        };
    }
    // Fallback a config global (variables de entorno)
    if (config.smtp?.host && config.smtp?.port) {
        return {
            host: config.smtp.host,
            port: config.smtp.port,
            secure: config.smtp.secure ?? false,
            user: config.smtp.user ?? '',
            pass: config.smtp.pass ?? '',
            from: config.smtp.from ?? `OBD2 Garage <noreply@${config.smtp.host}>`,
        };
    }
    return null;
}

/** Envía email usando nodemailer (import dinámico para no requerirlo si no se usa). */
async function sendEmail(smtp, to, subject, html) {
    const nodemailer = await import('nodemailer');
    const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    });
    await transporter.sendMail({
        from: smtp.from,
        to,
        subject,
        html,
    });
}

function buildTestHtml(payload) {
    return `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px">
        <h2>Test SMTP - OBD2 Garage</h2>
        <p>Si recibes este correo, la configuración SMTP funciona correctamente.</p>
        <pre style="background:#f2f6fa;padding:12px;border-radius:6px">${JSON.stringify(payload, null, 2)}</pre>
        <p style="color:#5b6b7b;font-size:12px">Enviado: ${payload.sentAt}</p>
    </body></html>`;
}
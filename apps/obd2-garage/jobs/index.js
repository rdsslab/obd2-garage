/**
 * Jobs programados (IntervalTask) para OpenFusionAPI.
 *
 * OpenFusionAPI ejecuta estos jobs según su schedule.
 * Equivalente a `setInterval` en el servidor standalone.
 */
import { nowIso } from '../handlers/utils.js';

const MAX_SEND_ATTEMPTS = 5;
const DAILY_EMAIL_LIMIT = 500;
const BACKOFF_MINUTES = [5, 15, 60, 360, 1440]; // 5m, 15m, 1h, 6h, 24h

export function registerJobs(app) {
    const { Notification, Reminder, MaintenancePlan, Vehicle, Customer, Organization } = app.models;

    // ------------------------------------------------------------- notification-dispatch
    // Cada 5 minutos: envía notificaciones pendientes
    app.intervalTask('notification-dispatch', '*/5 * * * *', async ({ sequelize, models, log }) => {
        const due = await Notification.findAll({
            where: {
                status: 'queued',
                [Op.or]: [
                    { next_attempt_at: null },
                    { next_attempt_at: { [Op.lte]: new Date() } },
                ],
            },
            limit: 100,
        });

        if (!due.length) return { processed: 0 };

        // Límite diario por organización
        const sentToday = await Notification.findAll({
            where: { status: 'sent', sent_at: { [Op.gte]: new Date(new Date().setHours(0,0,0,0)) } },
            attributes: ['org_id', [sequelize.fn('COUNT', '*'), 'count']],
            group: ['org_id'],
            raw: true,
        });
        const sentByOrg = new Map(sentToday.map(r => [r.org_id, parseInt(r.count)]));

        let processed = 0;
        for (const n of due) {
            const orgKey = n.org_id || '__global__';
            const todayCount = sentByOrg.get(orgKey) || 0;
            if (todayCount >= DAILY_EMAIL_LIMIT) {
                const tomorrow = new Date();
                tomorrow.setDate(tomorrow.getDate() + 1);
                tomorrow.setHours(6, 0, 0, 0);
                await n.update({ next_attempt_at: tomorrow.toISOString() });
                continue;
            }

            await n.update({ status: 'sending' });

            try {
                const smtp = await getSmtpConfig(n.org_id, { models: app.models });
                if (!smtp) throw new Error('SMTP no configurado');

                const payload = JSON.parse(n.payload_json || '{}');
                const { subject, html } = buildEmail(n.template, payload);

                await sendEmail(smtp, n.to_email, subject, html);

                await n.update({ status: 'sent', sent_at: nowIso(), error: null });
                sentByOrg.set(orgKey, todayCount + 1);
                processed++;
                log?.('info', `notification-dispatch: sent ${n.id} to ${n.to_email}`);
            } catch (err) {
                await markFailed(n, err.message);
                log?.('warn', `notification-dispatch failed ${n.id}: ${err.message}`);
            }
        }
        return { processed };
    });

    // ------------------------------------------------------------- maintenance-reminders
    // Diario a las 06:00: genera recordatorios de mantenimientos
    app.intervalTask('maintenance-reminders', '0 6 * * *', async ({ models, log }) => {
        const orgs = await Organization.findAll({ where: { deleted_at: null }, attributes: ['id', 'timezone'] });
        if (!orgs.length) return { remindersCreated: 0, notificationsQueued: 0 };

        let remindersCreated = 0;
        let notificationsQueued = 0;

        for (const org of orgs) {
            const tz = org.timezone || 'UTC';
            const now = new Date();
            const today = new Date(now.toLocaleString('en-US', { timeZone: tz }));
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);

            const plans = await MaintenancePlan.findAll({
                where: { org_id: org.id, active: true, deleted_at: null },
                include: [{ model: Vehicle, as: 'vehicle', required: true, include: [{ model: Customer, as: 'customer', required: false }] }],
            });

            for (const plan of plans) {
                const vehicle = plan.vehicle;
                if (!vehicle || vehicle.status === 'archived') continue;

                let dueByDate = false;
                if (plan.next_due_at) {
                    const due = new Date(plan.next_due_at);
                    if (due <= tomorrow) dueByDate = true;
                }

                let dueByKm = false;
                if (plan.next_due_m != null && vehicle.odometer_current_m != null) {
                    if (vehicle.odometer_current_m >= plan.next_due_m) dueByKm = true;
                }

                if (!dueByDate && !dueByKm) continue;

                // Evitar duplicados
                const existing = await Reminder.findOne({
                    where: {
                        org_id: org.id,
                        vehicle_id: vehicle.id,
                        status: 'pending',
                        [Op.or]: [{ due_at: plan.next_due_at }, { due_m: plan.next_due_m }],
                        created_at: { [Op.gt]: new Date(Date.now() - 7 * 24 * 3600 * 1000) },
                    },
                });
                if (existing) continue;

                const reminder = await Reminder.create({
                    id: crypto.randomUUID(),
                    org_id: org.id,
                    vehicle_id: vehicle.id,
                    kind: 'maintenance',
                    due_at: plan.next_due_at,
                    due_m: plan.next_due_m,
                    channel: 'email',
                    status: 'pending',
                    created_by: null,
                });
                remindersCreated++;

                if (vehicle.customer) {
                    const payload = {
                        customer: { name: vehicle.customer.name, email: vehicle.customer.email },
                        vehicle: { plate: vehicle.plate, make: vehicle.make, model: vehicle.model },
                        plan: { name: plan.maintenanceType?.name, next_due_m: plan.next_due_m, next_due_at: plan.next_due_at },
                        reminder_id: reminder.id,
                        baseUrl: process.env.APP_BASE_URL || `https://${org.slug}.obd2-garage.ofapi.app`,
                    };
                    await Notification.create({
                        id: crypto.randomUUID(),
                        org_id: org.id,
                        to_email: vehicle.customer.email,
                        template: dueByDate ? 'maintenance-overdue' : 'maintenance-due',
                        payload_json: JSON.stringify(payload),
                    });
                    notificationsQueued++;
                }
            }
        }
        log?.('info', `maintenance-reminders: ${remindersCreated} reminders, ${notificationsQueued} emails`);
        return { remindersCreated, notificationsQueued };
    });

    // ------------------------------------------------------------- usage-rollup
    // Diario a medianoche: recalcula contadores de uso
    app.intervalTask('usage-rollup', '0 0 * * *', async ({ models, log }) => {
        const orgs = await Organization.findAll({ where: { deleted_at: null }, attributes: ['id'] });
        for (const org of orgs) {
            const stats = await getOrgStats({ models: app.models }, org.id);
            const now = new Date();
            const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
            const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);

            await UsageCounter.upsert({
                org_id: org.id,
                period_start: periodStart,
                period_end: periodEnd,
                vehicles: stats.vehicles,
                users: stats.users,
                locations: stats.locations,
                storage_bytes: stats.storageBytes,
                emails_sent: 0, // se incrementa por separado
            });
        }
        log?.('info', 'usage-rollup completado');
    });
}

// ============================================================
// Helpers
// ============================================================

import { Op } from 'sequelize';
import crypto from 'crypto';

async function getSmtpConfig(orgId, { models }) {
    const org = await models.Organization.findByPk(orgId, { attributes: ['settings_json'] });
    if (org?.settings_json?.SMTP_HOST && org?.settings_json?.SMTP_PORT) {
        return {
            host: org.settings_json.SMTP_HOST,
            port: parseInt(org.settings_json.SMTP_PORT),
            secure: org.settings_json.SMTP_SECURE === 'true',
            user: org.settings_json.SMTP_USER || '',
            pass: org.settings_json.SMTP_PASS || '',
            from: org.settings_json.SMTP_FROM || `OBD2 Garage <noreply@${org.settings_json.SMTP_HOST}>`,
        };
    }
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

function buildEmail(template, payload) {
    const baseUrl = payload.baseUrl || '';
    const vehicle = payload.vehicle || {};
    const customer = payload.customer || {};
    const plan = payload.plan || {};

    switch (template) {
        case 'maintenance-due':
            return {
                subject: `Próximo mantenimiento: ${plan.name ?? 'servicio'} para ${vehicle.plate}`,
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px;max-width:600px;margin:0 auto">
                    <h2>Recordatorio de mantenimiento</h2>
                    <p>Hola ${customer.name ?? ''},</p>
                    <p>El vehículo <strong>${vehicle.make} ${vehicle.model} (${vehicle.plate})</strong> tiene un servicio próximo.</p>
                    <ul><li><strong>Tipo:</strong> ${plan.name ?? 'Mantenimiento'}</li></ul>
                    <p><a href="${baseUrl}/#/vehicles/${payload.vehicleId ?? ''}" style="background:#0284c7;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">Ver en el taller</a></p>
                    <hr><p style="color:#5b6b7b;font-size:12px">OBD2 Garage · ${new Date().toLocaleDateString()}</p>
                </body></html>`
            };
        case 'maintenance-overdue':
            return {
                subject: `Mantenimiento VENCIDO: ${plan.name ?? 'servicio'} para ${vehicle.plate}`,
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px;max-width:600px;margin:0 auto">
                    <h2 style="color:#dc2626">⚠ Mantenimiento vencido</h2>
                    <p>Hola ${customer.name ?? ''},</p>
                    <p>El vehículo <strong>${vehicle.make} ${vehicle.model} (${vehicle.plate})</strong> tiene un servicio <strong>vencido</strong>.</p>
                    <p><a href="${baseUrl}/#/vehicles/${payload.vehicleId ?? ''}" style="background:#dc2626;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">Ver en el taller</a></p>
                </body></html>`
            };
        case 'test':
            return {
                subject: 'Test SMTP - OBD2 Garage',
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px">
                    <h2>Test SMTP - OBD2 Garage</h2>
                    <p>Si recibes este correo, la configuración SMTP funciona correctamente.</p>
                    <pre style="background:#f2f6fa;padding:12px;border-radius:6px">${JSON.stringify(payload, null, 2)}</pre>
                </body></html>`
            };
        default:
            return {
                subject: `Notificación OBD2 Garage: ${template}`,
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px">
                    <h2>${template}</h2>
                    <pre>${JSON.stringify(payload, null, 2)}</pre>
                </body></html>`
            };
    }
}

async function markFailed(notification, error) {
    const attempts = (notification.attempts || 0) + 1;
    if (attempts >= 5) {
        await notification.update({ status: 'failed', attempts, error: String(error).slice(0, 500) });
    } else {
        await notification.update({ status: 'queued', attempts, next_attempt_at: computeBackoff(attempts - 1), error: String(error).slice(0, 500) });
    }
}

function computeBackoff(attempt) {
    const BACKOFF_MINUTES = [5, 15, 60, 360, 1440];
    const idx = Math.min(attempt, BACKOFF_MINUTES.length - 1);
    const mins = BACKOFF_MINUTES[idx];
    const d = new Date();
    d.setMinutes(d.getMinutes() + mins);
    return d.toISOString();
}

async function getOrgStats({ models }, orgId) {
    const vehicles = await models.Vehicle.count({ where: { org_id: orgId, deleted_at: null } });
    const users = await models.Membership.count({ where: { org_id: orgId, status: 'active' } });
    const locations = await models.Location.count({ where: { org_id: orgId, deleted_at: null } });
    const storage = await models.Attachment.sum('size_bytes', { where: { org_id: orgId, deleted_at: null } }) || 0;
    return { vehicles, users, locations, storageBytes: storage };
}
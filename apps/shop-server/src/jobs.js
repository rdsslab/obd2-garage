/**
 * Tareas programadas (docs §4.8, §8.9, §10):
 * - notification-dispatch: cada 5 min → envía cola de correo con reintentos.
 * - maintenance-reminders: diaria → genera recordatorios y mete en cola.
 *
 * Diseño simple: setInterval por job; sin dependencias externas.
 * En producción (OpenFusionAPI) se moverían a handlers cron del runtime.
 */
import { nowIso } from './db.js';

const MAX_SEND_ATTEMPTS = 5;
const DAILY_EMAIL_LIMIT = 500; // Gmail ~500/día, Workspace 2000

/** Dispatcher de notificaciones: procesa `queued` con `next_attempt_at <= now`. */
export async function runNotificationDispatch({ store, db, config, log }) {
    const due = store.getDueNotifications(100);
    if (!due.length) return { processed: 0 };

    // Límite diario por organización (evita ban de Gmail)
    const sentToday = db.prepare(
        `SELECT org_id, COUNT(*) AS c FROM notification
         WHERE status = 'sent' AND date(sent_at) = date('now')
         GROUP BY org_id`).all();

    const sentByOrg = new Map(sentToday.map(r => [r.org_id ?? '__global__', r.c]));
    let processed = 0;

    for (const n of due) {
        const orgKey = n.org_id ?? '__global__';
        const todayCount = sentByOrg.get(orgKey) ?? 0;
        if (todayCount >= DAILY_EMAIL_LIMIT) {
            // Reprograma para mañana temprano
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            tomorrow.setHours(6, 0, 0, 0);
            store.updateNotification(n.org_id, n.id, { nextAttemptAt: tomorrow.toISOString() });
            continue;
        }

        store.markNotificationSending(n.org_id, n.id);

        try {
            // Cargar config SMTP
            const smtp = await getSmtpConfig(n.org_id, store, db, config);
            if (!smtp) throw new Error('SMTP no configurado');

            const payload = JSON.parse(n.payload_json ?? '{}');
            const { subject, html } = buildEmail(n.template, payload);

            await sendEmail(smtp, n.to_email, subject, html);

            store.markNotificationSent(n.org_id, n.id);
            sentByOrg.set(orgKey, todayCount + 1);
            processed++;
            log('info', `notification-dispatch: sent ${n.id} to ${n.to_email} (template: ${n.template})`);
        } catch (err) {
            store.markNotificationFailed(n.org_id, n.id, err.message, MAX_SEND_ATTEMPTS);
            log('warn', `notification-dispatch: failed ${n.id} (${n.attempts + 1}/${MAX_SEND_ATTEMPTS}): ${err.message}`);
        }
    }
    return { processed };
}

/** Genera recordatorios de mantenimiento y mete en cola de notificaciones. */
export async function runMaintenanceReminders({ store, db, config, log }) {
    const orgs = db.prepare(`SELECT id, timezone FROM organization WHERE deleted_at IS NULL`).all();
    if (!orgs.length) return { remindersCreated: 0, notificationsQueued: 0 };

    let remindersCreated = 0;
    let notificationsQueued = 0;

    for (const org of orgs) {
        const tz = org.timezone || 'UTC';
        // "Hoy" en la zona del taller
        const now = new Date();
        const today = new Date(now.toLocaleString('en-US', { timeZone: tz }));
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        // Buscar planes activos con próximo servicio en 0-1 días (por fecha) o por km
        const plans = store.listMaintenancePlans(org.id, { activeOnly: true, limit: 1000 });
        const vehiclesWithPlans = new Map();

        for (const plan of plans) {
            const vehicle = store.getVehicle(org.id, plan.vehicleId);
            if (!vehicle || vehicle.status === 'archived') continue;

            // Por fecha
            let dueByDate = false;
            if (plan.nextDueAt) {
                const due = new Date(plan.nextDueAt);
                if (due <= tomorrow) dueByDate = true;
            }

            // Por km
            let dueByKm = false;
            if (plan.nextDueM != null && vehicle.odometerCurrentM != null) {
                if (vehicle.odometerCurrentM >= plan.nextDueM) dueByKm = true;
            }

            if (!dueByDate && !dueByKm) continue;

            // Evitar duplicados: ya existe reminder pending para este vehículo+plan?
            const existing = db.prepare(
                `SELECT 1 FROM reminder WHERE org_id = ? AND vehicle_id = ? AND status = 'pending'
                 AND (due_at = ? OR due_m = ?)
                 AND created_at > date('now', '-7 days')`
            ).get(org.id, plan.vehicleId, plan.nextDueAt, plan.nextDueM);
            if (existing) continue;

            // Crear reminder
            const reminder = store.createReminder({
                id: crypto.randomUUID(),
                orgId: org.id,
                vehicleId: plan.vehicleId,
                kind: 'maintenance',
                dueAt: plan.nextDueAt,
                dueM: plan.nextDueM,
                channel: 'email', // por defecto email para taller
                status: 'pending',
                createdBy: null,
            });
            remindersCreated++;

            // Si hay cliente con email, crear notificación
            if (vehicle.customerId) {
                const customer = store.getCustomer(org.id, vehicle.customerId);
                if (customer?.email && customer.userId) {
                    const payload = {
                        customer: { name: customer.name, email: customer.email },
                        vehicle: { plate: vehicle.plate, make: vehicle.make, model: vehicle.model },
                        plan: { name: plan.maintenanceTypeName, nextDueM: plan.nextDueM, nextDueAt: plan.nextDueAt },
                        reminderId: reminder.id,
                        baseUrl: config.appBaseUrl ?? `http://localhost:${config.port}`,
                    };
                    store.createNotification({
                        id: crypto.randomUUID(),
                        orgId: org.id,
                        toEmail: customer.email,
                        template: dueByDate ? 'maintenance-overdue' : 'maintenance-due',
                        payload,
                    });
                    notificationsQueued++;
                }
            }
        }
    }
    log('info', `maintenance-reminders: ${remindersCreated} reminders, ${notificationsQueued} emails queued`);
    return { remindersCreated, notificationsQueued };
}

/** Config SMTP: AppVars de la org > config global. */
async function getSmtpConfig(orgId, store, db, config) {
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

/** Envía email vía nodemailer. */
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

/** Construye subject/html según plantilla. */
function buildEmail(template, payload) {
    const baseUrl = payload.baseUrl ?? '';
    const vehicle = payload.vehicle ?? {};
    const customer = payload.customer ?? {};
    const plan = payload.plan ?? {};

    const plate = vehicle.plate ?? '—';
    const vname = [vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'tu vehículo';

    switch (template) {
        case 'maintenance-due': {
            const when = plan.nextDueM ? `a los ${plan.nextDueM.toLocaleString()} km` : plan.nextDueAt ? new Date(plan.nextDueAt).toLocaleDateString() : 'pronto';
            return {
                subject: `Próximo mantenimiento: ${plan.name ?? 'servicio'} para ${plate}`,
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px;max-width:600px;margin:0 auto">
                    <h2>Recordatorio de mantenimiento</h2>
                    <p>Hola ${customer.name ?? ''},</p>
                    <p>El vehículo <strong>${vname} (${plate})</strong> tiene un servicio próximo <strong>${when}</strong>:</p>
                    <ul><li><strong>Tipo:</strong> ${plan.name ?? 'Mantenimiento'}</li></ul>
                    <p><a href="${baseUrl}/#/vehicles/${payload.vehicleId ?? ''}" style="background:#0284c7;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">Ver en el taller</a></p>
                    <hr><p style="color:#5b6b7b;font-size:12px">OBD2 Garage · ${new Date().toLocaleDateString()}</p>
                </body></html>`
            };
        }
        case 'maintenance-overdue': {
            return {
                subject: `Mantenimiento VENCIDO: ${plan.name ?? 'servicio'} para ${plate}`,
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px;max-width:600px;margin:0 auto">
                    <h2 style="color:#dc2626">⚠ Mantenimiento vencido</h2>
                    <p>Hola ${customer.name ?? ''},</p>
                    <p>El vehículo <strong>${vname} (${plate})</strong> tiene un servicio <strong>vencido</strong>:</p>
                    <ul><li><strong>Tipo:</strong> ${plan.name ?? 'Mantenimiento'}</li></ul>
                    <p>Por favor agenda el servicio cuanto antes.</p>
                    <p><a href="${baseUrl}/#/vehicles/${payload.vehicleId ?? ''}" style="background:#dc2626;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">Ver en el taller</a></p>
                    <hr><p style="color:#5b6b7b;font-size:12px">OBD2 Garage · ${new Date().toLocaleDateString()}</p>
                </body></html>`
            };
        }
        case 'test': {
            return {
                subject: 'Test SMTP - OBD2 Garage',
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px">
                    <h2>Test SMTP - OBD2 Garage</h2>
                    <p>Si recibes este correo, la configuración SMTP funciona correctamente.</p>
                    <pre style="background:#f2f6fa;padding:12px;border-radius:6px">${JSON.stringify(payload, null, 2)}</pre>
                </body></html>`
            };
        }
        default: {
            return {
                subject: `Notificación OBD2 Garage: ${template}`,
                html: `<!doctype html><html><body style="font:14px/1.5 system-ui,sans-serif;color:#17202a;padding:24px">
                    <h2>${template}</h2>
                    <pre>${JSON.stringify(payload, null, 2)}</pre>
                </body></html>`
            };
        }
    }
}

/** Inicia los jobs recurrentes. */
export function startJobs({ store, db, config, log, intervalMs = 5 * 60 * 1000 }) {
    // notification-dispatch cada 5 min
    const dispatchTimer = setInterval(() => {
        runNotificationDispatch({ store, db, config, log }).catch(err => log('error', 'notification-dispatch error', err));
    }, intervalMs);

    // maintenance-reminders diario a las 06:00 hora servidor
    const scheduleDaily = () => {
        const now = new Date();
        const next = new Date(now);
        next.setHours(6, 0, 0, 0);
        if (next <= now) next.setDate(next.getDate() + 1);
        const ms = next - now;
        setTimeout(() => {
            runMaintenanceReminders({ store, db, config, log }).catch(err => log('error', 'maintenance-reminders error', err));
            scheduleDaily();
        }, ms);
    };
    scheduleDaily();

    return {
        stop: () => { clearInterval(dispatchTimer); }
    };
}
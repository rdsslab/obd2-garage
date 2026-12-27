/**
 * Cola de notificaciones/correos (docs §4.8 y §8.9).
 *
 * status: queued → sending → sent | failed
 * Reintentos con backoff exponencial (5 min, 15 min, 1 h, 6 h, 24 h...).
 * Límite configurable de intentos (por defecto 5).
 */
import { nowIso } from './db.js';
import { mapRow, buildAssignments } from '../data-utils.js';

const META_COLUMNS = `n.id, n.org_id, n.to_email, n.template, n.payload_json,
    n.status, n.attempts, n.next_attempt_at, n.sent_at, n.error,
    n.created_at, n.updated_at`;

const inClause = (values) => (values.length ? `IN (${values.map(() => '?').join(', ')})` : 'IN (NULL)');

function filtersFor(orgId, filters = {}) {
    const clauses = [];
    const values = [];
    if (orgId != null) {
        clauses.push('n.org_id = ?');
        values.push(String(orgId));
    }
    if (filters.status) { clauses.push('n.status = ?'); values.push(String(filters.status)); }
    if (filters.template) { clauses.push('n.template = ?'); values.push(String(filters.template)); }
    if (filters.from) { clauses.push('n.created_at >= ?'); values.push(String(filters.from)); }
    if (filters.to) { clauses.push('n.created_at <= ?'); values.push(String(filters.to)); }
    return { where: clauses.length ? clauses.join(' AND ') : '1=1', values };
}

const BACKOFF_MINUTES = [5, 15, 60, 360, 1440]; // 5m, 15m, 1h, 6h, 24h

function nextBackoff(attempt) {
    const idx = Math.min(attempt, BACKOFF_MINUTES.length - 1);
    const mins = BACKOFF_MINUTES[idx];
    const d = new Date();
    d.setMinutes(d.getMinutes() + mins);
    return d.toISOString();
}

export function withNotifications(store, db) {
    store.listNotifications = async (orgId, filters = {}) => {
        const { where, values } = filtersFor(orgId, filters);
        const limit = Math.min(Number(filters.limit) || 50, 200);
        const offset = Math.max(0, Number(filters.offset) || 0);
        return (await db.prepare(`SELECT ${META_COLUMNS}
            FROM notification n
            WHERE ${where}
            ORDER BY n.status = 'queued' DESC, n.next_attempt_at ASC, n.created_at ASC
            LIMIT ? OFFSET ?`)
            .all(...values, limit, offset)
            ).map(row => mapRow(row));
    };

    store.getNotification = async (orgId, id) => {
        const where = orgId != null ? 'n.id = ? AND n.org_id = ?' : 'n.id = ?';
        const params = orgId != null ? [String(id), String(orgId)] : [String(id)];
        return mapRow(await db.prepare(`SELECT ${META_COLUMNS} FROM notification n WHERE ${where}`).get(...params));
    };

    store.createNotification = async ({
        id, orgId = null, toEmail, template, payload, status = 'queued',
        attempts = 0, nextAttemptAt = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO notification
            (id, org_id, to_email, template, payload_json, status, attempts, next_attempt_at,
             created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(String(id), orgId ?? null, String(toEmail), String(template),
                JSON.stringify(payload), String(status), Number(attempts),
                nextAttemptAt, at, at);
        return await store.getNotification(orgId, id);
    };

    store.updateNotification = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values, { booleans: [] });
        if (!assignments.length) return await store.getNotification(orgId, id);
        values.push(String(id));
        if (orgId != null) values.push(String(orgId));
        const where = orgId != null ? 'WHERE id = ? AND org_id = ?' : 'WHERE id = ?';
        await db.prepare(`UPDATE notification SET ${assignments.join(', ')}, updated_at = ? ${where}`)
            .run(nowIso(), ...values);
        return await store.getNotification(orgId, id);
    };

    /** Marca como enviando y programa siguiente intento si falla. */
    store.markNotificationSending = async (orgId, id) =>
        await store.updateNotification(orgId, id, { status: 'sending' });

    /** Marca como enviado con éxito. */
    store.markNotificationSent = async (orgId, id) =>
        await store.updateNotification(orgId, id, { status: 'sent', sentAt: nowIso(), error: null });

    /** Incrementa intentos y programa reintento; si se agotan, marca failed. */
    store.markNotificationFailed = async (orgId, id, error, maxAttempts = 5) => {
        const n = await store.getNotification(orgId, id);
        if (!n) return null;
        const attempts = (n.attempts ?? 0) + 1;
        if (attempts >= maxAttempts) {
            return await store.updateNotification(orgId, id, {
                status: 'failed',
                attempts,
                error: String(error).slice(0, 500),
            });
        }
        return await store.updateNotification(orgId, id, {
            status: 'queued',
            attempts,
            nextAttemptAt: nextBackoff(attempts - 1),
            error: String(error).slice(0, 500),
        });
    };

    /** Obtiene notificaciones listas para enviar (queued + next_attempt_at <= now). */
    store.getDueNotifications = async (limit = 50) => {
        const now = nowIso();
        return (await db.prepare(`SELECT ${META_COLUMNS}
            FROM notification n
            WHERE n.status = 'queued'
              AND (n.next_attempt_at IS NULL OR n.next_attempt_at <= ?)
            ORDER BY n.created_at ASC
            LIMIT ?`).all(now, limit)).map(row => mapRow(row));
    };

    /** Stats para /admin/health: pendientes, enviando, fallidos hoy. */
    store.notificationStats = async (orgId) => {
        const base = orgId ? 'n.org_id = ?' : 'n.org_id IS NULL';
        const params = orgId ? [String(orgId)] : [];
        const total = (await db.prepare(`SELECT COUNT(*) AS c FROM notification n WHERE ${base}`).get(...params)).c;
        const queued = (await db.prepare(`SELECT COUNT(*) AS c FROM notification n WHERE ${base} AND n.status = 'queued'`).get(...params)).c;
        const sending = (await db.prepare(`SELECT COUNT(*) AS c FROM notification n WHERE ${base} AND n.status = 'sending'`).get(...params)).c;
        const failed = (await db.prepare(`SELECT COUNT(*) AS c FROM notification n WHERE ${base} AND n.status = 'failed'`).get(...params)).c;
        const sentToday = (await db.prepare(`SELECT COUNT(*) AS c FROM notification n WHERE ${base} AND n.status = 'sent' AND date(n.sent_at) = date('now')`).get(...params)).c;
        return { total, queued, sending, failed, sentToday };
    };
}
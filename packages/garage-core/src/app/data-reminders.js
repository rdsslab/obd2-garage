/**
 * Recordatorios de mantenimiento (docs §4.8): próximos servicios por km o fecha.
 *
 * Todo filtrado por `org_id` y sin borrado lógico (los recordatorios se
 * completan o cancelan, no se borran suavemente).
 */
import { nowIso } from './db.js';
import { mapRow, buildAssignments } from '../data-utils.js';

const META_COLUMNS = `r.id, r.org_id, r.vehicle_id, r.kind, r.due_at, r.due_m,
    r.channel, r.status, r.sent_at, r.acknowledged_at, r.created_by, r.created_at, r.updated_at`;

const inClause = (values) => (values.length ? `IN (${values.map(() => '?').join(', ')})` : 'IN (NULL)');

function filtersFor(orgId, filters = {}) {
    const clauses = ['r.org_id = ?'];
    const values = [String(orgId)];
    if (filters.vehicleId) { clauses.push('r.vehicle_id = ?'); values.push(String(filters.vehicleId)); }
    if (filters.vehicleIds) {
        clauses.push(`r.vehicle_id ${inClause(filters.vehicleIds)}`);
        values.push(...filters.vehicleIds.map(String));
    }
    if (filters.kind) { clauses.push('r.kind = ?'); values.push(String(filters.kind)); }
    if (filters.status) { clauses.push('r.status = ?'); values.push(String(filters.status)); }
    if (filters.from) { clauses.push('r.due_at >= ?'); values.push(String(filters.from)); }
    if (filters.to) { clauses.push('r.due_at <= ?'); values.push(String(filters.to)); }
    return { where: clauses.join(' AND '), values };
}

export function withReminders(store, db) {
    store.listReminders = async (orgId, filters = {}) => {
        const { where, values } = filtersFor(orgId, filters);
        const limit = Math.min(Number(filters.limit) || 50, 200);
        const offset = Math.max(0, Number(filters.offset) || 0);
        return (await db.prepare(`SELECT ${META_COLUMNS}
            FROM reminder r
            JOIN vehicle v ON v.id = r.vehicle_id
            WHERE ${where}
            ORDER BY r.due_at IS NULL, r.due_at ASC, r.id
            LIMIT ? OFFSET ?`)
            .all(...values, limit, offset)
            ).map(row => mapRow(row));
    };

    store.getReminder = async (orgId, id) => mapRow(await db.prepare(
        `SELECT ${META_COLUMNS} FROM reminder r
         WHERE r.id = ? AND r.org_id = ?`,
    ).get(String(id), String(orgId)));

    store.createReminder = async ({
        id, orgId, vehicleId, kind = 'maintenance', dueAt = null, dueM = null,
        channel = 'in_app', status = 'pending', createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO reminder
            (id, org_id, vehicle_id, kind, due_at, due_m, channel, status,
             created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(String(id), String(orgId), String(vehicleId), String(kind),
                dueAt, dueM == null ? null : Number(dueM), String(channel), String(status),
                createdBy, at, at);
        return await store.getReminder(orgId, id);
    };

    store.updateReminder = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values, { booleans: [] });
        if (!assignments.length) return await store.getReminder(orgId, id);
        values.push(String(id), String(orgId));
        await db.prepare(`UPDATE reminder SET ${assignments.join(', ')}, updated_at = ?
            WHERE id = ? AND org_id = ?`).run(nowIso(), ...values);
        return await store.getReminder(orgId, id);
    };

    /** Marca como enviado (para cola de email/in-app). */
    store.markReminderSent = async (orgId, id) => await store.updateReminder(orgId, id, { status: 'sent', sentAt: nowIso() });

    /** Marca como reconocido por el usuario. */
    store.acknowledgeReminder = async (orgId, id) => await store.updateReminder(orgId, id, { status: 'ack', acknowledgedAt: nowIso() });

    /** Cancela el recordatorio (no se borra, solo cambia estado). */
    store.cancelReminder = async (orgId, id) => await store.updateReminder(orgId, id, { status: 'cancelled' });

    /** Limpia recordatorios pasados de vehículos archivados/eliminados (opcional, job). */
    store.pruneReminders = async (orgId, beforeDate) => {
        return await db.prepare(`DELETE FROM reminder
            WHERE org_id = ? AND due_at IS NOT NULL AND due_at < ?
            AND vehicle_id NOT IN (SELECT id FROM vehicle WHERE org_id = ? AND deleted_at IS NULL)`)
            .run(String(orgId), String(beforeDate));
    };
}
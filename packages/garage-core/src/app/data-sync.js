/**
 * Datos de sincronización: change_log (cursor por organización + tombstones)
 * y sync_operation (idempotencia de push, docs §7.1 y §7.2).
 *
 * `seq` se asigna por organización dentro de la transacción de escritura
 * (BEGIN IMMEDIATE serializa, así que MAX(seq)+1 no tiene carreras).
 */
import { nowIso } from './db.js';
import { uuidv7 } from '@obd2/shop-core';

export function withSync(store, db) {
    store.maxSeq = async (orgId) => Number((await db.prepare(
        'SELECT COALESCE(MAX(seq), 0) AS m FROM change_log WHERE org_id = ?',
    ).get(String(orgId))).m);

    store.nextSeq = async (orgId) => await store.maxSeq(orgId) + 1;

    /** Añade un cambio al log; devuelve el seq asignado. */
    store.logChange = async ({
        orgId, entity, entityId = null, op, vehicleId = null,
        actorUserId = null, actorRole = null, deviceId = null, payload = null,
    }) => {
        const seq = await store.nextSeq(orgId);
        await db.prepare(`INSERT INTO change_log
            (id, org_id, seq, entity, entity_id, op, vehicle_id, actor_user_id, actor_role, device_id, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(
                uuidv7(), String(orgId), seq, String(entity), entityId, String(op), vehicleId,
                actorUserId, actorRole, deviceId,
                payload === null ? null : JSON.stringify(payload),
                nowIso(),
            );
        return seq;
    };

    /** Cambios desde `since` (exclusivo), en orden de seq. */
    store.getChangeLog = async (orgId, since = 0, limit = 500) => await db.prepare(
        `SELECT * FROM change_log WHERE org_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
    ).all(String(orgId), Math.max(0, Number(since) || 0), Math.min(Math.max(1, Number(limit) || 500), 500));

    /** Estado previo de un op_id: null si nunca llegó. */
    store.getSyncOperation = async (orgId, opId) => {
        const row = await db.prepare(
            'SELECT * FROM sync_operation WHERE op_id = ? AND org_id = ?',
        ).get(String(opId), String(orgId));
        return row ? { ...row, payload: row.payload_json ? JSON.parse(row.payload_json) : null } : null;
    };

    store.recordSyncOperation = async ({ opId, orgId, deviceId = null, entity = null, entityId = null, status, detail = null }) => {
        await db.prepare(`INSERT OR IGNORE INTO sync_operation
            (op_id, org_id, device_id, entity, entity_id, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(String(opId), String(orgId), deviceId, entity, entityId, String(status), nowIso());
        if (detail != null) {
            await db.prepare('UPDATE sync_operation SET status = ? WHERE op_id = ? AND org_id = ?')
                .run(String(status), String(opId), String(orgId));
        }
        return await store.getSyncOperation(orgId, opId);
    };

    /**
     * Purga de retención (docs §6.1 y §7.1): manual, por fechas y por lotes.
     *
     * - `change_log`: filas vencidas, conservando la última fila de cada
     *   entidad SOLO cuando es un upsert (compactación replay-segura). Si el
     *   último cambio de una entidad es un tombstone vencido, TODAS sus filas
     *   se purgan: la entidad desaparece del log y un dispositivo nuevo que
     *   repita el pull desde 0 obtiene el mismo estado final (nunca resucita).
     * - `sync_operation`: la idempotencia solo importa durante los reintentos.
     * - `audit_event`: conserva al menos 24 meses (docs §6.1).
     *
     * Con `dryRun` cuenta lo que purgaría sin borrar nada.
     */
    store.purgeRetention = async (orgId, { before, batchSize = 1000, dryRun = false } = {}) => {
        const cutoff = String(before);
        const batch = Math.max(1, Math.min(Number(batchSize) || 1000, 10_000));
        const auditCutoff = new Date(Math.min(
            Date.parse(cutoff),
            Date.now() - 730 * 24 * 3600 * 1000,
        )).toISOString();

        const purgeTable = async (table, where, values) => {
            if (dryRun) {
                return Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
                    .get(...values)).n);
            }
            let total = 0;
            for (;;) {
                const ids = (await db.prepare(`SELECT rowid AS rid FROM ${table} WHERE ${where} LIMIT ?`)
                    .all(...values, batch)
                    ).map(row => row.rid);
                if (!ids.length) break;
                const marks = ids.map(() => '?').join(',');
                await db.prepare(`DELETE FROM ${table} WHERE rowid IN (${marks})`).run(...ids);
                total += ids.length;
                if (ids.length < batch) break;
            }
            return total;
        };

        // Protegidos: la última fila de un grupo (entity, entity_id) SIEMPRE
        // QUE sea un upsert (estado final vivo). Si la última es un tombstone
        // vencido, TODO el grupo se purga: la entidad desaparece del log y un
        // dispositivo nuevo que repita el pull desde 0 no la resucita.
        const changeStale = `org_id = ? AND created_at < ? AND seq NOT IN (
            SELECT m.seq FROM change_log m
            WHERE m.org_id = ? AND m.op = 'upsert'
              AND m.seq = (
                  SELECT MAX(g.seq) FROM change_log g
                  WHERE g.org_id = m.org_id AND g.entity = m.entity
                    AND g.entity_id IS m.entity_id))`;

        return {
            changeLog: await purgeTable(
                'change_log',
                changeStale,
                [String(orgId), cutoff, String(orgId)],
            ),
            syncOperations: await purgeTable(
                'sync_operation',
                'org_id = ? AND created_at < ?',
                [String(orgId), cutoff],
            ),
            auditEvents: await purgeTable(
                'audit_event',
                'org_id = ? AND created_at < ?',
                [String(orgId), auditCutoff],
            ),
        };
    };
}

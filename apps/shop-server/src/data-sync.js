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
    store.maxSeq = (orgId) => Number(db.prepare(
        'SELECT COALESCE(MAX(seq), 0) AS m FROM change_log WHERE org_id = ?',
    ).get(String(orgId)).m);

    store.nextSeq = (orgId) => store.maxSeq(orgId) + 1;

    /** Añade un cambio al log; devuelve el seq asignado. */
    store.logChange = ({
        orgId, entity, entityId = null, op, vehicleId = null,
        actorUserId = null, actorRole = null, deviceId = null, payload = null,
    }) => {
        const seq = store.nextSeq(orgId);
        db.prepare(`INSERT INTO change_log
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
    store.getChangeLog = (orgId, since = 0, limit = 500) => db.prepare(
        `SELECT * FROM change_log WHERE org_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
    ).all(String(orgId), Math.max(0, Number(since) || 0), Math.min(Math.max(1, Number(limit) || 500), 500));

    /** Estado previo de un op_id: null si nunca llegó. */
    store.getSyncOperation = (orgId, opId) => {
        const row = db.prepare(
            'SELECT * FROM sync_operation WHERE op_id = ? AND org_id = ?',
        ).get(String(opId), String(orgId));
        return row ? { ...row, payload: row.payload_json ? JSON.parse(row.payload_json) : null } : null;
    };

    store.recordSyncOperation = ({ opId, orgId, deviceId = null, entity = null, entityId = null, status, detail = null }) => {
        db.prepare(`INSERT OR IGNORE INTO sync_operation
            (op_id, org_id, device_id, entity, entity_id, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(String(opId), String(orgId), deviceId, entity, entityId, String(status), nowIso());
        if (detail != null) {
            db.prepare('UPDATE sync_operation SET status = ? WHERE op_id = ? AND org_id = ?')
                .run(String(status), String(opId), String(orgId));
        }
        return store.getSyncOperation(orgId, opId);
    };
}

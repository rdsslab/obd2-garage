/**
 * Vínculos entre la PWA personal y los vehículos del taller (docs §4.2).
 *
 * El código de emparejamiento nunca se guarda en claro: el servidor guarda su
 * HMAC-SHA256. `status`: pending (código vivo) → active (aceptado) → revoked.
 */
import { nowIso } from './db.js';
import { mapRow } from '../data-utils.js';

export function withLinks(store, db) {
    store.createVehicleLink = async ({
        id, orgId, vehicleId, codeHash, permissions,
        createdBy = null, expiresAt = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO vehicle_link
            (id, org_id, vehicle_id, code_hash, permissions_json, status, attempts,
             created_by, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`)
            .run(id, String(orgId), String(vehicleId), codeHash,
                JSON.stringify(permissions), createdBy, at, expiresAt);
        return await store.getVehicleLinkById(id);
    };

    /** Búsqueda SIN filtro de organización: solo para resolver un token. */
    store.getVehicleLinkById = async (id) => {
        const row = await db.prepare('SELECT * FROM vehicle_link WHERE id = ?').get(String(id));
        if (!row) return null;
        const link = mapRow(row, { booleans: [] });
        link.permissions = row.permissions_json ? JSON.parse(row.permissions_json) : null;
        delete link.permissionsJson;
        return link;
    };

    store.findVehicleLinkByCodeHash = async (codeHash) => {
        const row = await db.prepare(
            `SELECT * FROM vehicle_link WHERE code_hash = ? AND status = 'pending'`,
        ).get(String(codeHash));
        return row ? await store.getVehicleLinkById(row.id) : null;
    };

    store.listVehicleLinks = async (orgId, { vehicleId = null, status = null, limit = 50 } = {}) => {
        const clauses = ['l.org_id = ?'];
        const values = [String(orgId)];
        if (vehicleId) { clauses.push('l.vehicle_id = ?'); values.push(String(vehicleId)); }
        if (status) { clauses.push('l.status = ?'); values.push(String(status)); }
        return (await db.prepare(`
            SELECT l.*, v.plate AS vehicle_plate, v.make AS vehicle_make, v.model AS vehicle_model
            FROM vehicle_link l
            JOIN vehicle v ON v.id = l.vehicle_id AND v.deleted_at IS NULL
            WHERE ${clauses.join(' AND ')}
            ORDER BY l.created_at DESC, l.id
            LIMIT ?`).all(...values, Math.min(Number(limit) || 50, 200))
            ).map(row => ({
                ...mapRow(row),
                permissions: row.permissions_json ? JSON.parse(row.permissions_json) : null,
                permissionsJson: undefined,
            }));
    };

    /** Campos mutables: estado, consentimiento, marcas de tiempo, intentos. */
    store.updateVehicleLink = async (orgId, id, fields) => {
        const columns = {
            permissions: 'permissions_json',
            acceptedAt: 'accepted_at',
            revokedAt: 'revoked_at',
            customerUserId: 'customer_user_id',
        };
        const assignments = [];
        const values = [];
        for (const [key, value] of Object.entries(fields)) {
            if (!(key in columns) && !['status', 'attempts'].includes(key)) continue;
            assignments.push(`${columns[key] ?? key} = ?`);
            values.push(key === 'permissions' ? JSON.stringify(value) : value);
        }
        if (!assignments.length) return await store.getVehicleLinkById(id);
        values.push(String(id), String(orgId));
        await db.prepare(`UPDATE vehicle_link SET ${assignments.join(', ')}
            WHERE id = ? AND org_id = ?`).run(...values);
        return await store.getVehicleLinkById(id);
    };

    /** Contador atómico de intentos; devuelve el valor tras incrementar. */
    store.bumpLinkAttempts = async (id) => {
        await db.prepare('UPDATE vehicle_link SET attempts = attempts + 1 WHERE id = ?').run(String(id));
        return (await store.getVehicleLinkById(id)).attempts;
    };

    store.countActiveLinks = async (orgId, vehicleId) => Number((await db.prepare(
        `SELECT COUNT(*) AS n FROM vehicle_link
         WHERE org_id = ? AND vehicle_id = ? AND status = 'active'`,
    ).get(String(orgId), String(vehicleId))).n);
}

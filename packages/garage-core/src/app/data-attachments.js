/**
 * Adjuntos (docs §4.7): fotos de factura y documentos en la base.
 *
 * El BLOB vive en `attachment.data` y NUNCA se devuelve en los listados. El
 * tamaño y el SHA-256 los calcula el servidor; el cliente puede enviar su
 * hash como comprobación, pero no se confía en él. Todo se filtra por
 * `org_id` y `deleted_at IS NULL`.
 */
import { nowIso } from './db.js';
import { mapRow, buildAssignments } from '../data-utils.js';

const META_COLUMNS = `a.id, a.org_id, a.vehicle_id, a.entity, a.entity_id, a.kind,
    a.mime, a.size_bytes, a.sha256, a.created_by, a.created_at, a.updated_at, a.deleted_at`;

const inClause = (values) => (values.length ? `IN (${values.map(() => '?').join(', ')})` : 'IN (NULL)');

function filtersFor(orgId, filters = {}) {
    const clauses = ['a.org_id = ?', 'a.deleted_at IS NULL'];
    const values = [String(orgId)];
    if (filters.vehicleId) { clauses.push('a.vehicle_id = ?'); values.push(String(filters.vehicleId)); }
    if (filters.vehicleIds) {
        clauses.push(`a.vehicle_id ${inClause(filters.vehicleIds)}`);
        values.push(...filters.vehicleIds.map(String));
    }
    if (filters.locationId) { clauses.push('v.home_location_id = ?'); values.push(String(filters.locationId)); }
    if (filters.entity) { clauses.push('a.entity = ?'); values.push(String(filters.entity)); }
    if (filters.entityId) { clauses.push('a.entity_id = ?'); values.push(String(filters.entityId)); }
    if (filters.kind) { clauses.push('a.kind = ?'); values.push(String(filters.kind)); }
    if (filters.from) { clauses.push('a.created_at >= ?'); values.push(String(filters.from)); }
    if (filters.to) { clauses.push('a.created_at <= ?'); values.push(String(filters.to)); }
    return { where: clauses.join(' AND '), values };
}

export function withAttachments(store, db) {
    store.listAttachments = async (orgId, filters = {}) => {
        const { where, values } = filtersFor(orgId, filters);
        return (await db.prepare(`SELECT ${META_COLUMNS}
            FROM attachment a
            JOIN vehicle v ON v.id = a.vehicle_id AND v.deleted_at IS NULL
            WHERE ${where}
            ORDER BY a.created_at DESC, a.id
            LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(filters.limit) || 50, 200), Math.max(0, Number(filters.offset) || 0))
            ).map(row => mapRow(row));
    };

    store.getAttachment = async (orgId, id) => mapRow(await db.prepare(
        `SELECT ${META_COLUMNS} FROM attachment a
         WHERE a.id = ? AND a.org_id = ? AND a.deleted_at IS NULL`,
    ).get(String(id), String(orgId)));

    /** Metadatos + BLOB, solo para la descarga puntual. */
    store.getAttachmentData = async (orgId, id) => {
        const row = await db.prepare(
            `SELECT ${META_COLUMNS}, a.data FROM attachment a
             WHERE a.id = ? AND a.org_id = ? AND a.deleted_at IS NULL`,
        ).get(String(id), String(orgId));
        return row ? { ...mapRow(row), data: row.data } : null;
    };

    store.createAttachment = async ({
        id, orgId, vehicleId, entity = 'vehicle', entityId = null, kind = 'photo',
        mime, sizeBytes, sha256, data, createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO attachment
            (id, org_id, vehicle_id, entity, entity_id, kind, mime, size_bytes, sha256, data,
             created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(String(id), String(orgId), String(vehicleId), String(entity), entityId,
                String(kind), String(mime), Number(sizeBytes), String(sha256), data,
                createdBy, at, at);
        return await store.getAttachment(orgId, id);
    };

    /** Borrado lógico y auditado; el BLOB se libera al compactar la base. */
    store.deleteAttachment = async (orgId, id) => {
        const before = await store.getAttachment(orgId, id);
        if (!before) return null;
        const values = [];
        const assignments = buildAssignments({ deletedAt: nowIso() }, values);
        values.push(String(id), String(orgId));
        await db.prepare(`UPDATE attachment SET ${assignments.join(', ')}
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`).run(...values);
        return before;
    };
}

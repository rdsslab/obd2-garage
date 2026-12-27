/**
 * Catálogos de combustible y mantenimiento (docs §4.3).
 *
 * `org_id NULL` es el catálogo global (precargado por la migración v2);
 * `org_id` es un override del taller. La lista efectiva oculta el global
 * cuando el taller lo sobreescribe con el mismo `code`.
 */
import { nowIso } from './db.js';
import { mapRow, buildAssignments } from '../data-utils.js';

const TABLES = { fuel: 'fuel_type', maintenance: 'maintenance_type' };

const tableFor = (kind) => {
    const table = TABLES[kind];
    if (!table) throw new Error(`Catálogo desconocido: ${kind}`);
    return table;
};

const mapCatalog = (row) => {
    const item = mapRow(row, { booleans: ['active'] });
    item.scope = row.org_id ? 'org' : 'global';
    return item;
};

export function withCatalogs(store, db) {
    const selectOne = async (kind, orgId, id) => await db.prepare(
        `SELECT * FROM ${tableFor(kind)} WHERE id = ? AND (org_id IS NULL OR org_id = ?)`,
    ).get(String(id), String(orgId));

    /** Lista efectiva: overrides del taller + globales no sobrescritos. */
    store.listCatalog = async (kind, orgId, { includeInactive = false } = {}) => {
        const rows = await db.prepare(`SELECT * FROM ${tableFor(kind)}
            WHERE org_id IS NULL OR org_id = ?
            ORDER BY code, sort, id`).all(String(orgId));
        const overridden = new Set(rows.filter(r => r.org_id).map(r => r.code));
        return rows
            .filter(r => includeInactive || r.active === 1)
            .filter(r => r.org_id || !overridden.has(r.code))
            .map(mapCatalog);
    };

    store.getCatalog = async (kind, orgId, id) => {
        const row = await selectOne(kind, orgId, id);
        return row ? mapCatalog(row) : null;
    };

    /** Devuelve la fila si pertenece a la organización; `false` si es global. */
    store.getOrgCatalog = async (kind, orgId, id) => {
        const row = await db.prepare(`SELECT * FROM ${tableFor(kind)} WHERE id = ?`).get(String(id));
        if (!row) return null;
        if (!row.org_id) return { row: mapCatalog(row), isGlobal: true };
        if (row.org_id !== String(orgId)) return null;
        return { row: mapCatalog(row), isGlobal: false };
    };

    store.findCatalogByCode = async (kind, orgId, code) => {
        const row = await db.prepare(`SELECT * FROM ${tableFor(kind)} WHERE org_id = ? AND code = ?`)
            .get(String(orgId), String(code));
        return row ? mapCatalog(row) : null;
    };

    /** ¿El id es usable por esta organización (global activo u propio)? */
    store.isCatalogUsable = async (kind, orgId, id) => {
        const row = await selectOne(kind, orgId, id);
        return Boolean(row && row.active === 1);
    };

    store.createCatalog = async (kind, { id, orgId, code, name, category = null, sort = 0, active = true }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO ${tableFor(kind)} (id, org_id, code, name, category, sort, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, orgId, code, name, category, sort, active ? 1 : 0, at, at);
        return await store.getCatalog(kind, orgId, id);
    };

    store.updateCatalog = async (kind, orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values, { booleans: ['active'] });
        if (!assignments.length) return await store.getCatalog(kind, orgId, id);
        values.push(nowIso(), id, orgId);
        await db.prepare(`UPDATE ${tableFor(kind)} SET ${assignments.join(', ')}, updated_at = ?
            WHERE id = ? AND org_id = ?`)
            .run(...values);
        return await store.getCatalog(kind, orgId, id);
    };
}

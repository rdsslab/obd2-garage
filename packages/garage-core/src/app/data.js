/**
 * Módulo de datos del taller: EL único lugar donde se aplica el aislamiento.
 *
 * Reglas de la casa (docs/ARQUITECTURA_SAAS.md §3.2 y §10):
 * - Toda consulta de negocio recibe un contexto con `orgId` resuelto de la
 *   membresía y añade `org_id = ?` (y `deleted_at IS NULL` si corresponde).
 * - Ningún método acepta `org_id` del cliente; el contexto lo decide auth.
 * - Toda mutación de negocio pasa por aquí para poder escribir auditoría
 *   en `audit_event` desde la capa HTTP.
 */
import { nowIso } from './db.js';
import { mapRow, buildAssignments, plain } from '../data-utils.js';
import { withCatalogs } from './data-catalogs.js';
import { withBook } from './data-book.js';
import { withSync } from './data-sync.js';
import { withLinks } from './data-links.js';
import { withDiagnostics } from './data-diagnostics.js';
import { withAttachments } from './data-attachments.js';
import { withReminders } from './data-reminders.js';
import { withNotifications } from './data-notifications.js';
import { withPlans } from './data-plans.js';

export function createStore(db) {
    const store = {};

    // ---------------------------------------------------------------- usuarios

    store.getUserByEmail = async (email) => {
        const row = await db.prepare('SELECT * FROM app_user WHERE email = ?').get(String(email).toLowerCase());
        return mapRow(row);
    };

    store.getUser = async (id) => mapRow(await db.prepare('SELECT * FROM app_user WHERE id = ?').get(String(id)));

    store.createUser = async ({ id, email, passwordHash, name = null }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO app_user (id, email, password_hash, name, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run(id, String(email).toLowerCase(), passwordHash, name, at, at);
        return mapRow(await db.prepare('SELECT * FROM app_user WHERE id = ?').get(id));
    };

    // --------------------------------------------------------------- organizaciones

    store.getOrg = async (id) => mapRow(
        await db.prepare('SELECT * FROM organization WHERE id = ? AND deleted_at IS NULL').get(String(id)),
    );

    store.getOrgBySlug = async (slug) => mapRow(
        await db.prepare('SELECT * FROM organization WHERE slug = ? AND deleted_at IS NULL').get(String(slug)),
    );

    store.countOrgs = async () => Number((await db.prepare('SELECT COUNT(*) AS n FROM organization WHERE deleted_at IS NULL').get()).n);

    store.createOrg = async ({ id, name, slug, planCode = 'free', timezone = 'UTC', currency = 'USD', units = 'metric' }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO organization
            (id, name, slug, plan_code, status, timezone, currency, units, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`)
            .run(id, name, slug, planCode, timezone, currency, units, at, at);
        return await store.getOrg(id);
    };

    store.updateOrg = async (orgId, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return await store.getOrg(orgId);
        // Orden de placeholders: campos, updated_at, filtro.
        values.push(nowIso(), orgId);
        await db.prepare(`UPDATE organization SET ${assignments.join(', ')}, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
            .run(...values);
        return await store.getOrg(orgId);
    };

    /** Organizaciones activas del usuario, con su membresía. */
    store.listOrgsForUser = async (userId) => {
        const rows = await db.prepare(`
            SELECT o.*, m.id AS membership_id, m.role AS role, m.status AS membership_status,
                   m.home_location_id AS membership_home_location_id, m.created_at AS member_since
            FROM membership m
            JOIN organization o ON o.id = m.org_id AND o.deleted_at IS NULL
            WHERE m.user_id = ? AND m.status = 'active' AND m.deleted_at IS NULL
            ORDER BY o.created_at, o.id
        `).all(String(userId));
        return rows.map(row => {
            const org = mapRow(row, { booleans: [] });
            org.membership = {
                id: row.membership_id,
                role: row.role,
                status: row.membership_status,
                homeLocationId: row.membership_home_location_id,
                memberSince: row.member_since,
            };
            delete org.membershipId;
            delete org.role;
            delete org.membershipStatus;
            delete org.membershipHomeLocationId;
            delete org.memberSince;
            return org;
        });
    };

    // --------------------------------------------------------------- membresías

    store.createMembership = async ({ id, orgId, userId, role, homeLocationId = null }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO membership (id, org_id, user_id, role, home_location_id, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`)
            .run(id, orgId, userId, role, homeLocationId, at, at);
        return await store.getMembershipById(orgId, id);
    };

    store.getMembership = async (orgId, userId) => mapRow(
        await db.prepare(`SELECT * FROM membership
            WHERE org_id = ? AND user_id = ? AND deleted_at IS NULL`).get(String(orgId), String(userId)),
    );

    store.getMembershipById = async (orgId, membershipId) => mapRow(
        await db.prepare(`SELECT * FROM membership WHERE org_id = ? AND id = ? AND deleted_at IS NULL`)
            .get(String(orgId), String(membershipId)),
    );

    store.listMembershipsOfUser = async (userId) => (await db.prepare(
        `SELECT * FROM membership WHERE user_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY created_at, id`,
    ).all(String(userId))).map(mapRow);

    store.listMembers = async (orgId) => {
        const rows = await db.prepare(`
            SELECT m.*, u.email, u.name AS user_name, u.created_at AS user_created_at
            FROM membership m
            JOIN app_user u ON u.id = m.user_id
            WHERE m.org_id = ? AND m.deleted_at IS NULL
            ORDER BY m.created_at, m.id
        `).all(String(orgId));
        return rows.map(row => {
            const member = mapRow(row);
            member.user = { id: row.user_id, email: row.email, name: row.user_name, createdAt: row.user_created_at };
            delete member.email;
            delete member.userName;
            delete member.userCreatedAt;
            return member;
        });
    };

    store.updateMembership = async (orgId, membershipId, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return await store.getMembershipById(orgId, membershipId);
        values.push(nowIso(), membershipId, orgId);
        await db.prepare(`UPDATE membership SET ${assignments.join(', ')}, updated_at = ?
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return await store.getMembershipById(orgId, membershipId);
    };

    /** Revocar acceso: se elimina la membresía (la auditoría conserva el rastro). */
    store.deleteMembership = async (orgId, membershipId) => {
        const before = await store.getMembershipById(orgId, membershipId);
        if (!before) return null;
        await db.prepare('DELETE FROM membership WHERE id = ? AND org_id = ?').run(membershipId, orgId);
        return before;
    };

    store.countActiveOwners = async (orgId) => Number((await db.prepare(
        `SELECT COUNT(*) AS n FROM membership
         WHERE org_id = ? AND role = 'owner' AND status = 'active' AND deleted_at IS NULL`,
    ).get(String(orgId))).n);

    // --------------------------------------------------------------- ubicaciones

    store.getLocation = async (orgId, id) => mapRow(
        await db.prepare('SELECT * FROM location WHERE org_id = ? AND id = ? AND deleted_at IS NULL')
            .get(String(orgId), String(id)),
        { booleans: ['active'] },
    );

    store.listLocations = async (orgId) => {
        const rows = await db.prepare(`SELECT * FROM location
            WHERE org_id = ? AND deleted_at IS NULL ORDER BY active DESC, name, id`)
            .all(String(orgId));
        return rows.map(row => mapRow(row, { booleans: ['active'] }));
    };

    store.countLocations = async (orgId) => Number((await db.prepare(
        'SELECT COUNT(*) AS n FROM location WHERE org_id = ? AND deleted_at IS NULL',
    ).get(String(orgId))).n);

    store.createLocation = async ({ id, orgId, name, address = null, phone = null, timezone = null, active = true }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO location (id, org_id, name, address, phone, timezone, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, orgId, name, address, phone, timezone, active ? 1 : 0, at, at);
        return await store.getLocation(orgId, id);
    };

    store.updateLocation = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values, { booleans: ['active'] });
        if (!assignments.length) return await store.getLocation(orgId, id);
        values.push(nowIso(), id, orgId);
        await db.prepare(`UPDATE location SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return await store.getLocation(orgId, id);
    };

    store.deleteLocation = async (orgId, id) => {
        const before = await store.getLocation(orgId, id);
        if (!before) return null;
        await db.prepare('UPDATE location SET deleted_at = ?, updated_at = ?, rev = rev + 1 WHERE id = ? AND org_id = ?')
            .run(nowIso(), nowIso(), id, orgId);
        return before;
    };

    // --------------------------------------------------------------- clientes

    store.getCustomer = async (orgId, id) => mapRow(
        await db.prepare('SELECT * FROM customer WHERE org_id = ? AND id = ? AND deleted_at IS NULL')
            .get(String(orgId), String(id)),
    );

    store.getCustomerByUser = async (orgId, userId) => mapRow(
        await db.prepare('SELECT * FROM customer WHERE org_id = ? AND user_id = ? AND deleted_at IS NULL')
            .get(String(orgId), String(userId)),
    );

    store.listCustomers = async (orgId, { q = null, limit = 50, offset = 0 } = {}) => {
        const clauses = ['org_id = ?', 'deleted_at IS NULL'];
        const values = [String(orgId)];
        if (q) {
            clauses.push('(name LIKE ? COLLATE NOCASE OR phone LIKE ? COLLATE NOCASE OR email LIKE ? COLLATE NOCASE)');
            const like = `%${String(q).replace(/[%_]/g, ch => `\\${ch}`)}%`;
            values.push(like, like, like);
        }
        const rows = await db.prepare(`SELECT * FROM customer WHERE ${clauses.join(' AND ')}
            ORDER BY name, id LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(limit) || 50, 200), Math.max(0, Number(offset) || 0));
        return rows.map(mapRow);
    };

    store.countCustomers = async (orgId) => Number((await db.prepare(
        'SELECT COUNT(*) AS n FROM customer WHERE org_id = ? AND deleted_at IS NULL',
    ).get(String(orgId))).n);

    store.createCustomer = async ({ id, orgId, name, phone = null, email = null, userId = null, notes = null }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO customer (id, org_id, name, phone, email, user_id, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, orgId, name, phone, email, userId, notes, at, at);
        return await store.getCustomer(orgId, id);
    };

    store.updateCustomer = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return await store.getCustomer(orgId, id);
        values.push(nowIso(), id, orgId);
        await db.prepare(`UPDATE customer SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return await store.getCustomer(orgId, id);
    };

    // --------------------------------------------------------------- vehículos

    const VEHICLE_SELECT = `
        SELECT v.*, c.user_id AS customer_user_id, l.name AS home_location_name
        FROM vehicle v
        LEFT JOIN customer c ON c.id = v.customer_id AND c.deleted_at IS NULL
        LEFT JOIN location l ON l.id = v.home_location_id AND l.deleted_at IS NULL
    `;

    const mapVehicle = (row) => {
        if (!row) return null;
        const vehicle = mapRow(row, {});
        vehicle.customerUserId = row.customer_user_id ?? null;
        vehicle.homeLocationName = row.home_location_name ?? null;
        return vehicle;
    };

    store.getVehicle = async (orgId, id) => mapVehicle(await db.prepare(`${VEHICLE_SELECT}
        WHERE v.id = ? AND v.org_id = ? AND v.deleted_at IS NULL`).get(String(id), String(orgId)));

    store.findVehicleByVin = async (orgId, vin) => mapVehicle(await db.prepare(`${VEHICLE_SELECT}
        WHERE v.org_id = ? AND v.vin = ? AND v.deleted_at IS NULL`).get(String(orgId), String(vin)));

    store.listVehicles = async (orgId, { locationId = null, status = null, q = null, customerId = null, limit = 50, offset = 0, count = false } = {}) => {
        const clauses = ['v.org_id = ?', 'v.deleted_at IS NULL'];
        const values = [String(orgId)];
        if (locationId) { clauses.push('v.home_location_id = ?'); values.push(String(locationId)); }
        if (status) { clauses.push('v.status = ?'); values.push(String(status)); }
        if (customerId) { clauses.push('v.customer_id = ?'); values.push(String(customerId)); }
        if (q) {
            clauses.push('(v.plate LIKE ? COLLATE NOCASE OR v.vin LIKE ? COLLATE NOCASE OR v.make LIKE ? COLLATE NOCASE OR v.model LIKE ? COLLATE NOCASE)');
            const like = `%${String(q).replace(/[%_]/g, ch => `\\${ch}`)}%`;
            values.push(like, like, like, like);
        }
        const where = clauses.join(' AND ');
        const rows = await db.prepare(`${VEHICLE_SELECT} WHERE ${where}
            ORDER BY v.updated_at DESC, v.id LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(limit) || 50, 200), Math.max(0, Number(offset) || 0));
        const result = { items: rows.map(mapVehicle) };
        if (count) {
            result.total = Number((await db.prepare(`SELECT COUNT(*) AS n FROM vehicle v WHERE ${where}`).get(...values)).n);
        }
        return result;
    };

    store.countVehicles = async (orgId) => Number((await db.prepare(
        'SELECT COUNT(*) AS n FROM vehicle WHERE org_id = ? AND deleted_at IS NULL',
    ).get(String(orgId))).n);

    store.createVehicle = async ({
        id, orgId, homeLocationId = null, customerId = null, vin = null, plate = null,
        make = null, model = null, year = null, engine = null, color = null,
        fuelTypeId = null, tankCapacityMl = null, odometerInitialM = null, odometerCurrentM = null,
        currency = null, units = null, status = 'active', notes = null, createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO vehicle
            (id, org_id, home_location_id, customer_id, vin, plate, make, model, year, engine, color,
             fuel_type_id, tank_capacity_ml, odometer_initial_m, odometer_current_m, currency, units,
             status, notes, created_by, created_at, updated_at, rev)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
            .run(id, orgId, homeLocationId, customerId, vin, plate, make, model, year, engine, color,
                fuelTypeId, tankCapacityMl, odometerInitialM, odometerCurrentM, currency, units,
                status, notes, createdBy, at, at);
        return await store.getVehicle(orgId, id);
    };

    store.updateVehicle = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return await store.getVehicle(orgId, id);
        values.push(nowIso(), id, orgId);
        await db.prepare(`UPDATE vehicle SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return await store.getVehicle(orgId, id);
    };

    /**
     * Archivar: cambia el estado, conserva el historial y sigue listable con
     * `status=archived`. El borrado real (tombstone) es otra operación.
     */
    store.archiveVehicle = async (orgId, id) => {
        const before = await store.getVehicle(orgId, id);
        if (!before) return null;
        await db.prepare(`UPDATE vehicle SET status = 'archived', updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(nowIso(), id, orgId);
        return before;
    };

    // --------------------------------------------------------------- auditoría

    store.writeAudit = async ({
        id, orgId, actorUserId = null, actorRole = null, action, entity, entityId = null,
        before = null, after = null, ip = null, userAgent = null,
    }) => {
        await db.prepare(`INSERT INTO audit_event
            (id, org_id, actor_user_id, actor_role, action, entity, entity_id, before_json, after_json, ip, user_agent, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(
                id, String(orgId), actorUserId, actorRole, action, entity, entityId,
                before === null ? null : JSON.stringify(before),
                after === null ? null : JSON.stringify(after),
                ip, userAgent, nowIso(),
            );
    };

    store.listAudit = async (orgId, { limit = 100, entity = null, entityId = null } = {}) => {
        const clauses = ['org_id = ?'];
        const values = [String(orgId)];
        if (entity) { clauses.push('entity = ?'); values.push(String(entity)); }
        if (entityId) { clauses.push('entity_id = ?'); values.push(String(entityId)); }
        const rows = await db.prepare(`SELECT * FROM audit_event WHERE ${clauses.join(' AND ')}
            ORDER BY created_at DESC, id DESC LIMIT ?`)
            .all(...values, Math.min(Number(limit) || 100, 500));
        return rows.map(row => {
            const event = mapRow(row);
            event.before = event.beforeJson ? JSON.parse(row.before_json) : null;
            event.after = event.afterJson ? JSON.parse(row.after_json) : null;
            delete event.beforeJson;
            delete event.afterJson;
            return event;
        });
    };

    store.countAudit = async (orgId) => Number((await db.prepare(
        'SELECT COUNT(*) AS n FROM audit_event WHERE org_id = ?',
    ).get(String(orgId))).n);

    // Catálogos (fuel_type, maintenance_type), libro (combustible, gastos,
    // mantenimiento) y sincronización (change_log, sync_operation). Métodos
    // añadidos por composición; todos filtran org_id.
    withCatalogs(store, db);
    withBook(store, db);
    withSync(store, db);
    withLinks(store, db);
    withDiagnostics(store, db);
    withAttachments(store, db);
    withReminders(store, db);
    withNotifications(store, db);
    withPlans(store, db);

    store.db = db;
    return store;
}

/** Utilidad de tests: objeto plano desde una fila. */
export const rowToObject = plain;

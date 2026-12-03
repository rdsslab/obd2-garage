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

const toSnake = (key) => key.replace(/[A-Z0-9]/g, ch => `_${ch.toLowerCase()}`);

const toCamel = (key) => key.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

const plain = (row) => {
    if (!row) return null;
    const out = {};
    for (const [key, value] of Object.entries(row)) out[key] = value;
    return out;
};

/** Fila SQL → objeto camelCase para la API. */
function mapRow(row, { booleans = [] } = {}) {
    if (!row) return null;
    const out = {};
    for (const [key, value] of Object.entries(row)) {
        if (booleans.includes(key)) out[toCamel(key)] = value === 1 || value === true;
        else out[toCamel(key)] = value;
    }
    return out;
}

/** SET dinámico a partir de campos ya validados (lista blanca). */
function buildAssignments(fields, values, { booleans = [] } = {}) {
    const assignments = [];
    for (const [key, value] of Object.entries(fields)) {
        if (!Object.prototype.hasOwnProperty.call(fields, key)) continue;
        const column = toSnake(key);
        values.push(booleans.includes(key) ? (value ? 1 : 0) : value);
        assignments.push(`${column} = ?`);
    }
    return assignments;
}

export function createStore(db) {
    const store = {};

    // ---------------------------------------------------------------- usuarios

    store.getUserByEmail = (email) => {
        const row = db.prepare('SELECT * FROM app_user WHERE email = ?').get(String(email).toLowerCase());
        return mapRow(row);
    };

    store.getUser = (id) => mapRow(db.prepare('SELECT * FROM app_user WHERE id = ?').get(String(id)));

    store.createUser = ({ id, email, passwordHash, name = null }) => {
        const at = nowIso();
        db.prepare(`INSERT INTO app_user (id, email, password_hash, name, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run(id, String(email).toLowerCase(), passwordHash, name, at, at);
        return mapRow(db.prepare('SELECT * FROM app_user WHERE id = ?').get(id));
    };

    // --------------------------------------------------------------- organizaciones

    store.getOrg = (id) => mapRow(
        db.prepare('SELECT * FROM organization WHERE id = ? AND deleted_at IS NULL').get(String(id)),
    );

    store.getOrgBySlug = (slug) => mapRow(
        db.prepare('SELECT * FROM organization WHERE slug = ? AND deleted_at IS NULL').get(String(slug)),
    );

    store.countOrgs = () => Number(db.prepare('SELECT COUNT(*) AS n FROM organization WHERE deleted_at IS NULL').get().n);

    store.createOrg = ({ id, name, slug, planCode = 'free', timezone = 'UTC', currency = 'USD', units = 'metric' }) => {
        const at = nowIso();
        db.prepare(`INSERT INTO organization
            (id, name, slug, plan_code, status, timezone, currency, units, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)`)
            .run(id, name, slug, planCode, timezone, currency, units, at, at);
        return store.getOrg(id);
    };

    store.updateOrg = (orgId, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return store.getOrg(orgId);
        // Orden de placeholders: campos, updated_at, filtro.
        values.push(nowIso(), orgId);
        db.prepare(`UPDATE organization SET ${assignments.join(', ')}, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
            .run(...values);
        return store.getOrg(orgId);
    };

    /** Organizaciones activas del usuario, con su membresía. */
    store.listOrgsForUser = (userId) => {
        const rows = db.prepare(`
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

    store.createMembership = ({ id, orgId, userId, role, homeLocationId = null }) => {
        const at = nowIso();
        db.prepare(`INSERT INTO membership (id, org_id, user_id, role, home_location_id, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`)
            .run(id, orgId, userId, role, homeLocationId, at, at);
        return store.getMembershipById(orgId, id);
    };

    store.getMembership = (orgId, userId) => mapRow(
        db.prepare(`SELECT * FROM membership
            WHERE org_id = ? AND user_id = ? AND deleted_at IS NULL`).get(String(orgId), String(userId)),
    );

    store.getMembershipById = (orgId, membershipId) => mapRow(
        db.prepare(`SELECT * FROM membership WHERE org_id = ? AND id = ? AND deleted_at IS NULL`)
            .get(String(orgId), String(membershipId)),
    );

    store.listMembershipsOfUser = (userId) => db.prepare(
        `SELECT * FROM membership WHERE user_id = ? AND status = 'active' AND deleted_at IS NULL ORDER BY created_at, id`,
    ).all(String(userId)).map(mapRow);

    store.listMembers = (orgId) => {
        const rows = db.prepare(`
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

    store.updateMembership = (orgId, membershipId, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return store.getMembershipById(orgId, membershipId);
        values.push(nowIso(), membershipId, orgId);
        db.prepare(`UPDATE membership SET ${assignments.join(', ')}, updated_at = ?
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return store.getMembershipById(orgId, membershipId);
    };

    /** Revocar acceso: se elimina la membresía (la auditoría conserva el rastro). */
    store.deleteMembership = (orgId, membershipId) => {
        const before = store.getMembershipById(orgId, membershipId);
        if (!before) return null;
        db.prepare('DELETE FROM membership WHERE id = ? AND org_id = ?').run(membershipId, orgId);
        return before;
    };

    store.countActiveOwners = (orgId) => Number(db.prepare(
        `SELECT COUNT(*) AS n FROM membership
         WHERE org_id = ? AND role = 'owner' AND status = 'active' AND deleted_at IS NULL`,
    ).get(String(orgId)).n);

    // --------------------------------------------------------------- ubicaciones

    store.getLocation = (orgId, id) => mapRow(
        db.prepare('SELECT * FROM location WHERE org_id = ? AND id = ? AND deleted_at IS NULL')
            .get(String(orgId), String(id)),
        { booleans: ['active'] },
    );

    store.listLocations = (orgId) => {
        const rows = db.prepare(`SELECT * FROM location
            WHERE org_id = ? AND deleted_at IS NULL ORDER BY active DESC, name, id`)
            .all(String(orgId));
        return rows.map(row => mapRow(row, { booleans: ['active'] }));
    };

    store.countLocations = (orgId) => Number(db.prepare(
        'SELECT COUNT(*) AS n FROM location WHERE org_id = ? AND deleted_at IS NULL',
    ).get(String(orgId)).n);

    store.createLocation = ({ id, orgId, name, address = null, phone = null, timezone = null, active = true }) => {
        const at = nowIso();
        db.prepare(`INSERT INTO location (id, org_id, name, address, phone, timezone, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, orgId, name, address, phone, timezone, active ? 1 : 0, at, at);
        return store.getLocation(orgId, id);
    };

    store.updateLocation = (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values, { booleans: ['active'] });
        if (!assignments.length) return store.getLocation(orgId, id);
        values.push(nowIso(), id, orgId);
        db.prepare(`UPDATE location SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return store.getLocation(orgId, id);
    };

    store.deleteLocation = (orgId, id) => {
        const before = store.getLocation(orgId, id);
        if (!before) return null;
        db.prepare('UPDATE location SET deleted_at = ?, updated_at = ?, rev = rev + 1 WHERE id = ? AND org_id = ?')
            .run(nowIso(), nowIso(), id, orgId);
        return before;
    };

    // --------------------------------------------------------------- clientes

    store.getCustomer = (orgId, id) => mapRow(
        db.prepare('SELECT * FROM customer WHERE org_id = ? AND id = ? AND deleted_at IS NULL')
            .get(String(orgId), String(id)),
    );

    store.getCustomerByUser = (orgId, userId) => mapRow(
        db.prepare('SELECT * FROM customer WHERE org_id = ? AND user_id = ? AND deleted_at IS NULL')
            .get(String(orgId), String(userId)),
    );

    store.listCustomers = (orgId, { q = null, limit = 50, offset = 0 } = {}) => {
        const clauses = ['org_id = ?', 'deleted_at IS NULL'];
        const values = [String(orgId)];
        if (q) {
            clauses.push('(name LIKE ? COLLATE NOCASE OR phone LIKE ? COLLATE NOCASE OR email LIKE ? COLLATE NOCASE)');
            const like = `%${String(q).replace(/[%_]/g, ch => `\\${ch}`)}%`;
            values.push(like, like, like);
        }
        const rows = db.prepare(`SELECT * FROM customer WHERE ${clauses.join(' AND ')}
            ORDER BY name, id LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(limit) || 50, 200), Math.max(0, Number(offset) || 0));
        return rows.map(mapRow);
    };

    store.countCustomers = (orgId) => Number(db.prepare(
        'SELECT COUNT(*) AS n FROM customer WHERE org_id = ? AND deleted_at IS NULL',
    ).get(String(orgId)).n);

    store.createCustomer = ({ id, orgId, name, phone = null, email = null, userId = null, notes = null }) => {
        const at = nowIso();
        db.prepare(`INSERT INTO customer (id, org_id, name, phone, email, user_id, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, orgId, name, phone, email, userId, notes, at, at);
        return store.getCustomer(orgId, id);
    };

    store.updateCustomer = (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return store.getCustomer(orgId, id);
        values.push(nowIso(), id, orgId);
        db.prepare(`UPDATE customer SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return store.getCustomer(orgId, id);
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

    store.getVehicle = (orgId, id) => mapVehicle(db.prepare(`${VEHICLE_SELECT}
        WHERE v.id = ? AND v.org_id = ? AND v.deleted_at IS NULL`).get(String(id), String(orgId)));

    store.findVehicleByVin = (orgId, vin) => mapVehicle(db.prepare(`${VEHICLE_SELECT}
        WHERE v.org_id = ? AND v.vin = ? AND v.deleted_at IS NULL`).get(String(orgId), String(vin)));

    store.listVehicles = (orgId, { locationId = null, status = null, q = null, customerId = null, limit = 50, offset = 0, count = false } = {}) => {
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
        const rows = db.prepare(`${VEHICLE_SELECT} WHERE ${where}
            ORDER BY v.updated_at DESC, v.id LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(limit) || 50, 200), Math.max(0, Number(offset) || 0));
        const result = { items: rows.map(mapVehicle) };
        if (count) {
            result.total = Number(db.prepare(`SELECT COUNT(*) AS n FROM vehicle v WHERE ${where}`).get(...values).n);
        }
        return result;
    };

    store.countVehicles = (orgId) => Number(db.prepare(
        'SELECT COUNT(*) AS n FROM vehicle WHERE org_id = ? AND deleted_at IS NULL',
    ).get(String(orgId)).n);

    store.createVehicle = ({
        id, orgId, homeLocationId = null, customerId = null, vin = null, plate = null,
        make = null, model = null, year = null, engine = null, color = null,
        fuelTypeId = null, tankCapacityMl = null, odometerInitialM = null, odometerCurrentM = null,
        currency = null, units = null, status = 'active', notes = null, createdBy = null,
    }) => {
        const at = nowIso();
        db.prepare(`INSERT INTO vehicle
            (id, org_id, home_location_id, customer_id, vin, plate, make, model, year, engine, color,
             fuel_type_id, tank_capacity_ml, odometer_initial_m, odometer_current_m, currency, units,
             status, notes, created_by, created_at, updated_at, rev)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
            .run(id, orgId, homeLocationId, customerId, vin, plate, make, model, year, engine, color,
                fuelTypeId, tankCapacityMl, odometerInitialM, odometerCurrentM, currency, units,
                status, notes, createdBy, at, at);
        return store.getVehicle(orgId, id);
    };

    store.updateVehicle = (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return store.getVehicle(orgId, id);
        values.push(nowIso(), id, orgId);
        db.prepare(`UPDATE vehicle SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return store.getVehicle(orgId, id);
    };

    /**
     * Archivar: cambia el estado, conserva el historial y sigue listable con
     * `status=archived`. El borrado real (tombstone) es otra operación.
     */
    store.archiveVehicle = (orgId, id) => {
        const before = store.getVehicle(orgId, id);
        if (!before) return null;
        db.prepare(`UPDATE vehicle SET status = 'archived', updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(nowIso(), id, orgId);
        return before;
    };

    // --------------------------------------------------------------- auditoría

    store.writeAudit = ({
        id, orgId, actorUserId = null, actorRole = null, action, entity, entityId = null,
        before = null, after = null, ip = null, userAgent = null,
    }) => {
        db.prepare(`INSERT INTO audit_event
            (id, org_id, actor_user_id, actor_role, action, entity, entity_id, before_json, after_json, ip, user_agent, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(
                id, String(orgId), actorUserId, actorRole, action, entity, entityId,
                before === null ? null : JSON.stringify(before),
                after === null ? null : JSON.stringify(after),
                ip, userAgent, nowIso(),
            );
    };

    store.listAudit = (orgId, { limit = 100, entity = null, entityId = null } = {}) => {
        const clauses = ['org_id = ?'];
        const values = [String(orgId)];
        if (entity) { clauses.push('entity = ?'); values.push(String(entity)); }
        if (entityId) { clauses.push('entity_id = ?'); values.push(String(entityId)); }
        const rows = db.prepare(`SELECT * FROM audit_event WHERE ${clauses.join(' AND ')}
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

    store.countAudit = (orgId) => Number(db.prepare(
        'SELECT COUNT(*) AS n FROM audit_event WHERE org_id = ?',
    ).get(String(orgId)).n);

    store.db = db;
    return store;
}

/** Utilidad de tests: objeto plano desde una fila. */
export const rowToObject = plain;

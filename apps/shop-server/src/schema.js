/**
 * Esquema del taller, versión 1.
 *
 * Tipos portables (docs/ARQUITECTURA_SAAS.md §4): ids TEXT con UUID v7,
 * fechas TEXT ISO 8601 en UTC, dinero/distancias enteros, booleanos 0/1 en
 * SQLite (BOOLEAN en PostgreSQL cuando se porte), borrado lógico con
 * `deleted_at` y concurrencia con `rev` que sube el servidor en cada escritura.
 *
 * Cada migración es idempotente y se aplica en orden; `schema_migration`
 * guarda qué versión tiene la base.
 */

export const SCHEMA_VERSION = 4;

/**
 * Catálogos globales (org_id NULL) con UUID fijos: idempotentes y estables
 * entre entornos. Los talleres crean overrides con sus propios UUID v7.
 */
const GLOBAL_FUEL_TYPES = [
    ['00000000-0000-7000-8000-000000000001', 'gasoline', 'Gasolina', 'liquid', 10],
    ['00000000-0000-7000-8000-000000000002', 'diesel', 'Diésel', 'liquid', 20],
    ['00000000-0000-7000-8000-000000000003', 'glp', 'GLP', 'gas', 30],
    ['00000000-0000-7000-8000-000000000004', 'gnv', 'GNV', 'gas', 40],
    ['00000000-0000-7000-8000-000000000005', 'electric', 'Eléctrico', 'electric', 50],
    ['00000000-0000-7000-8000-000000000006', 'hybrid', 'Híbrido', 'hybrid', 60],
    ['00000000-0000-7000-8000-000000000007', 'e85', 'E85', 'liquid', 70],
];

const GLOBAL_MAINTENANCE_TYPES = [
    ['00000000-0000-7000-8000-000000000011', 'oil-change', 'Cambio de aceite', 'preventive', 10],
    ['00000000-0000-7000-8000-000000000012', 'oil-filter', 'Filtro de aceite', 'preventive', 20],
    ['00000000-0000-7000-8000-000000000013', 'air-filter', 'Filtro de aire', 'preventive', 30],
    ['00000000-0000-7000-8000-000000000014', 'fuel-filter', 'Filtro de combustible', 'preventive', 40],
    ['00000000-0000-7000-8000-000000000015', 'spark-plugs', 'Bujías', 'preventive', 50],
    ['00000000-0000-7000-8000-000000000016', 'brake-pads', 'Pastillas de freno', 'corrective', 60],
    ['00000000-0000-7000-8000-000000000017', 'tires-rotation', 'Rotación de llantas', 'routine', 70],
    ['00000000-0000-7000-8000-000000000018', 'timing-belt', 'Correa de distribución', 'preventive', 80],
    ['00000000-0000-7000-8000-000000000019', 'coolant', 'Refrigerante', 'preventive', 90],
    ['00000000-0000-7000-8000-000000000020', 'inspection', 'Inspección general', 'routine', 100],
];

export const MIGRATIONS = [
    {
        version: 1,
        statements: [
            `CREATE TABLE IF NOT EXISTS schema_migration (
                version INTEGER PRIMARY KEY,
                applied_at TEXT NOT NULL
            )`,

            `CREATE TABLE IF NOT EXISTS app_user (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                name TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`,

            `CREATE TABLE IF NOT EXISTS organization (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                slug TEXT NOT NULL UNIQUE,
                plan_code TEXT NOT NULL DEFAULT 'free',
                status TEXT NOT NULL DEFAULT 'active',
                timezone TEXT NOT NULL DEFAULT 'UTC',
                currency TEXT NOT NULL DEFAULT 'USD',
                units TEXT NOT NULL DEFAULT 'metric',
                settings_json TEXT,
                trial_ends_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            )`,

            `CREATE TABLE IF NOT EXISTS location (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                name TEXT NOT NULL,
                address TEXT,
                phone TEXT,
                timezone TEXT,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_location_org ON location (org_id, deleted_at)`,

            `CREATE TABLE IF NOT EXISTS membership (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                user_id TEXT NOT NULL REFERENCES app_user(id),
                role TEXT NOT NULL,
                home_location_id TEXT REFERENCES location(id),
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT,
                UNIQUE (org_id, user_id)
            )`,
            `CREATE INDEX IF NOT EXISTS idx_membership_user ON membership (user_id, deleted_at)`,

            `CREATE TABLE IF NOT EXISTS customer (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                name TEXT NOT NULL,
                phone TEXT,
                email TEXT,
                user_id TEXT REFERENCES app_user(id),
                notes TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_customer_org ON customer (org_id, deleted_at)`,

            `CREATE TABLE IF NOT EXISTS vehicle (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                home_location_id TEXT REFERENCES location(id),
                customer_id TEXT REFERENCES customer(id),
                vin TEXT,
                plate TEXT,
                make TEXT,
                model TEXT,
                year INTEGER,
                engine TEXT,
                color TEXT,
                fuel_type_id TEXT,
                tank_capacity_ml INTEGER,
                odometer_initial_m INTEGER,
                odometer_current_m INTEGER,
                currency TEXT,
                units TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                notes TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_vehicle_org ON vehicle (org_id, updated_at)`,
            `CREATE INDEX IF NOT EXISTS idx_vehicle_customer ON vehicle (customer_id, deleted_at)`,

            `CREATE TABLE IF NOT EXISTS audit_event (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL,
                actor_user_id TEXT,
                actor_role TEXT,
                action TEXT NOT NULL,
                entity TEXT NOT NULL,
                entity_id TEXT,
                before_json TEXT,
                after_json TEXT,
                ip TEXT,
                user_agent TEXT,
                created_at TEXT NOT NULL
            )`,
            `CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_event (org_id, created_at)`,
            `CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_event (entity, entity_id)`,
        ],
    },
    {
        version: 2,
        statements: [
            // Los overrides del taller llevan org_id; NULL es el catálogo global.
            `CREATE TABLE IF NOT EXISTS fuel_type (
                id TEXT PRIMARY KEY,
                org_id TEXT REFERENCES organization(id),
                code TEXT NOT NULL,
                name TEXT NOT NULL,
                category TEXT,
                sort INTEGER NOT NULL DEFAULT 0,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`,
            `CREATE INDEX IF NOT EXISTS idx_fuel_type_org ON fuel_type (org_id, code)`,

            `CREATE TABLE IF NOT EXISTS maintenance_type (
                id TEXT PRIMARY KEY,
                org_id TEXT REFERENCES organization(id),
                code TEXT NOT NULL,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'preventive',
                sort INTEGER NOT NULL DEFAULT 0,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`,
            `CREATE INDEX IF NOT EXISTS idx_maintenance_type_org ON maintenance_type (org_id, code)`,

            // attachment_id se guarda sin FK: la tabla attachment llega en Fase 4.
            `CREATE TABLE IF NOT EXISTS fuel_entry (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                filled_at TEXT NOT NULL,
                odometer_m INTEGER NOT NULL,
                volume_ml INTEGER NOT NULL,
                total_cents INTEGER NOT NULL,
                currency TEXT NOT NULL,
                fuel_type_id TEXT REFERENCES fuel_type(id),
                is_full INTEGER NOT NULL DEFAULT 0,
                station TEXT,
                notes TEXT,
                attachment_id TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_fuel_entry_vehicle ON fuel_entry (vehicle_id, filled_at)`,
            `CREATE INDEX IF NOT EXISTS idx_fuel_entry_org ON fuel_entry (org_id, updated_at)`,

            `CREATE TABLE IF NOT EXISTS expense (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                category TEXT NOT NULL,
                incurred_at TEXT NOT NULL,
                odometer_m INTEGER,
                amount_cents INTEGER NOT NULL,
                currency TEXT NOT NULL,
                vendor TEXT,
                notes TEXT,
                attachment_id TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_expense_vehicle ON expense (vehicle_id, incurred_at)`,
            `CREATE INDEX IF NOT EXISTS idx_expense_org ON expense (org_id, updated_at)`,

            `CREATE TABLE IF NOT EXISTS maintenance_plan (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                maintenance_type_id TEXT REFERENCES maintenance_type(id),
                interval_km INTEGER,
                interval_months INTEGER,
                last_service_m INTEGER,
                last_service_at TEXT,
                next_due_m INTEGER,
                next_due_at TEXT,
                active INTEGER NOT NULL DEFAULT 1,
                notes TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_maintenance_plan_vehicle ON maintenance_plan (vehicle_id, deleted_at)`,
            `CREATE INDEX IF NOT EXISTS idx_maintenance_plan_org ON maintenance_plan (org_id, updated_at)`,

            `CREATE TABLE IF NOT EXISTS maintenance_record (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                plan_id TEXT REFERENCES maintenance_plan(id),
                maintenance_type_id TEXT REFERENCES maintenance_type(id),
                performed_at TEXT NOT NULL,
                odometer_m INTEGER,
                labor_cents INTEGER,
                parts_cents INTEGER,
                total_cents INTEGER NOT NULL,
                currency TEXT NOT NULL,
                vendor TEXT,
                notes TEXT,
                attachment_id TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                rev INTEGER NOT NULL DEFAULT 1,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_maintenance_record_vehicle ON maintenance_record (vehicle_id, performed_at)`,
            `CREATE INDEX IF NOT EXISTS idx_maintenance_record_org ON maintenance_record (org_id, updated_at)`,
        ],
        // Catálogos globales precargados (solo si no existen por code).
        seed: (db, at) => {
            const fuel = db.prepare(`INSERT INTO fuel_type (id, org_id, code, name, category, sort, active, created_at, updated_at)
                VALUES (?, NULL, ?, ?, ?, ?, 1, ?, ?)`);
            for (const [id, code, name, category, sort] of GLOBAL_FUEL_TYPES) {
                fuel.run(id, code, name, category, sort, at, at);
            }
            const maintenance = db.prepare(`INSERT INTO maintenance_type (id, org_id, code, name, category, sort, active, created_at, updated_at)
                VALUES (?, NULL, ?, ?, ?, ?, 1, ?, ?)`);
            for (const [id, code, name, category, sort] of GLOBAL_MAINTENANCE_TYPES) {
                maintenance.run(id, code, name, category, sort, at, at);
            }
        },
    },
    {
        version: 3,
        statements: [
            // Registro de cambios por organización: alimenta /sync/pull y los
            // tombstones (op = 'delete', se conservan 180 días, docs §7).
            `CREATE TABLE IF NOT EXISTS change_log (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL,
                seq INTEGER NOT NULL,
                entity TEXT NOT NULL,
                entity_id TEXT,
                op TEXT NOT NULL,
                vehicle_id TEXT,
                actor_user_id TEXT,
                actor_role TEXT,
                device_id TEXT,
                payload_json TEXT,
                created_at TEXT NOT NULL
            )`,
            `CREATE UNIQUE INDEX IF NOT EXISTS idx_change_log_org_seq ON change_log (org_id, seq)`,
            `CREATE INDEX IF NOT EXISTS idx_change_log_vehicle ON change_log (org_id, vehicle_id)`,

            // Idempotencia del push: cada op_id se aplica una sola vez (docs §7.1).
            `CREATE TABLE IF NOT EXISTS sync_operation (
                op_id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL,
                device_id TEXT,
                entity TEXT,
                entity_id TEXT,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL
            )`,
            `CREATE INDEX IF NOT EXISTS idx_sync_operation_org ON sync_operation (org_id, created_at)`,
        ],
    },
    {
        version: 4,
        statements: [
            // Emparejamiento PWA personal ↔ taller (docs §4.2 y §7.6). El
            // código de 8 caracteres nunca se guarda: solo su HMAC. `expires_at`
            // aplica al código pendiente; `attempts` limita la fuerza bruta.
            `CREATE TABLE IF NOT EXISTS vehicle_link (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL,
                vehicle_id TEXT NOT NULL,
                customer_user_id TEXT,
                code_hash TEXT,
                permissions_json TEXT,
                status TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                created_by TEXT,
                created_at TEXT NOT NULL,
                expires_at TEXT,
                accepted_at TEXT,
                revoked_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_vehicle_link_org ON vehicle_link (org_id, status)`,
            `CREATE INDEX IF NOT EXISTS idx_vehicle_link_vehicle ON vehicle_link (org_id, vehicle_id)`,
            `CREATE INDEX IF NOT EXISTS idx_vehicle_link_code ON vehicle_link (code_hash)`,
        ],
    },
];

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

export const SCHEMA_VERSION = 1;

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
];

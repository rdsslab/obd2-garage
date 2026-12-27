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

export const SCHEMA_VERSION = 9;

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
        // Devuelve una promesa solo cuando el adaptador es asíncrono (Postgres);
        // con `node:sqlite` crudo los `run` son síncronos y no hay nada que esperar.
        seed: (db, at) => {
            const jobs = [];
            const fuel = db.prepare(`INSERT INTO fuel_type (id, org_id, code, name, category, sort, active, created_at, updated_at)
                VALUES (?, NULL, ?, ?, ?, ?, 1, ?, ?)`);
            for (const [id, code, name, category, sort] of GLOBAL_FUEL_TYPES) {
                jobs.push(fuel.run(id, code, name, category, sort, at, at));
            }
            const maintenance = db.prepare(`INSERT INTO maintenance_type (id, org_id, code, name, category, sort, active, created_at, updated_at)
                VALUES (?, NULL, ?, ?, ?, ?, 1, ?, ?)`);
            for (const [id, code, name, category, sort] of GLOBAL_MAINTENANCE_TYPES) {
                jobs.push(maintenance.run(id, code, name, category, sort, at, at));
            }
            if (jobs.some((job) => job && typeof job.then === 'function')) {
                return Promise.all(jobs);
            }
            return undefined;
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
    {
        version: 5,
        statements: [
            // Diagnóstico, anomalías y grabaciones (docs §4.6). Las lecturas de
            // DTC son append-only: cada lectura/borrado es un evento con fecha.
            `CREATE TABLE IF NOT EXISTS dtc_event (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                read_at TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'shop',
                codes_json TEXT NOT NULL DEFAULT '[]',
                mil_status TEXT,
                freeze_frame_json TEXT,
                cleared INTEGER NOT NULL DEFAULT 0,
                notes TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_dtc_event_vehicle ON dtc_event (vehicle_id, read_at)`,
            `CREATE INDEX IF NOT EXISTS idx_dtc_event_org ON dtc_event (org_id, read_at)`,

            `CREATE TABLE IF NOT EXISTS anomaly (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                detected_at TEXT NOT NULL,
                kind TEXT NOT NULL,
                severity TEXT NOT NULL,
                payload_json TEXT,
                buffer_start_at TEXT,
                buffer_end_at TEXT,
                status TEXT NOT NULL DEFAULT 'open',
                notified_at TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_anomaly_vehicle ON anomaly (vehicle_id, detected_at)`,
            `CREATE INDEX IF NOT EXISTS idx_anomaly_org ON anomaly (org_id, status, detected_at)`,

            // Las grabaciones personales llevan `expires_at` (15 días, prorrogable);
            // las del taller se conservan sin límite (docs §6.1).
            `CREATE TABLE IF NOT EXISTS recording (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                started_at TEXT NOT NULL,
                ended_at TEXT,
                source TEXT NOT NULL DEFAULT 'shop',
                sample_rate_ms INTEGER,
                retention_policy TEXT,
                expires_at TEXT,
                chunk_count INTEGER NOT NULL DEFAULT 0,
                total_samples INTEGER NOT NULL DEFAULT 0,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_recording_vehicle ON recording (vehicle_id, started_at)`,
            `CREATE INDEX IF NOT EXISTS idx_recording_org ON recording (org_id, started_at)`,

            `CREATE TABLE IF NOT EXISTS recording_chunk (
                id TEXT PRIMARY KEY,
                recording_id TEXT NOT NULL REFERENCES recording(id),
                seq INTEGER NOT NULL,
                started_at TEXT,
                ended_at TEXT,
                sample_count INTEGER NOT NULL DEFAULT 0,
                encoding TEXT NOT NULL DEFAULT 'jsonl',
                data TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                sha256 TEXT,
                created_at TEXT NOT NULL,
                UNIQUE (recording_id, seq)
            )`,
            `CREATE INDEX IF NOT EXISTS idx_recording_chunk_recording ON recording_chunk (recording_id, seq)`,
        ],
    },
    {
        version: 6,
        statements: [
            // Adjuntos (docs §4.7): fotos de factura y documentos. En SQLite el
            // BLOB es nativo; al portar a PostgreSQL/MySQL se sustituye por
            // BYTEA/LONGBLOB sin cambiar el resto del esquema. `data` nunca
            // sale en los listados: solo en la descarga binaria.
            `CREATE TABLE IF NOT EXISTS attachment (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                entity TEXT NOT NULL DEFAULT 'vehicle',
                entity_id TEXT,
                kind TEXT NOT NULL DEFAULT 'photo',
                mime TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                sha256 TEXT NOT NULL,
                data BLOB NOT NULL,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            )`,
            `CREATE INDEX IF NOT EXISTS idx_attachment_vehicle ON attachment (org_id, vehicle_id, created_at)`,
            `CREATE INDEX IF NOT EXISTS idx_attachment_entity ON attachment (entity, entity_id)`,
            `CREATE INDEX IF NOT EXISTS idx_attachment_sha ON attachment (org_id, sha256)`,
        ],
    },
    {
        version: 7,
        statements: [
            // Recordatorios de mantenimiento (docs §4.8): próximos servicios
            // por kilómetro o fecha, con canal de notificación y estado.
            `CREATE TABLE IF NOT EXISTS reminder (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                vehicle_id TEXT NOT NULL REFERENCES vehicle(id),
                kind TEXT NOT NULL DEFAULT 'maintenance',
                due_at TEXT,
                due_m INTEGER,
                channel TEXT NOT NULL DEFAULT 'in_app',
                status TEXT NOT NULL DEFAULT 'pending',
                sent_at TEXT,
                acknowledged_at TEXT,
                created_by TEXT REFERENCES app_user(id),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`,
            `CREATE INDEX IF NOT EXISTS idx_reminder_vehicle ON reminder (org_id, vehicle_id, due_at)`,
            `CREATE INDEX IF NOT EXISTS idx_reminder_status ON reminder (org_id, status, due_at)`,
        ],
    },
    {
        version: 8,
        statements: [
            // Cola de notificaciones/correos (docs §4.8 y §8.9):
            // org_id NULL permite notificaciones globales (p.ej. sistema).
            // template: 'maintenance-due', 'maintenance-overdue', 'custom', etc.
            // payload_json: datos para la plantilla (vehicle, customer, dueAt, dueKm, link...).
            // Reintentos: attempts < MAX_ATTEMPTS, next_attempt_at con backoff exponencial.
            `CREATE TABLE IF NOT EXISTS notification (
                id TEXT PRIMARY KEY,
                org_id TEXT REFERENCES organization(id),
                to_email TEXT NOT NULL,
                template TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued',
                attempts INTEGER NOT NULL DEFAULT 0,
                next_attempt_at TEXT,
                sent_at TEXT,
                error TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`,
            `CREATE INDEX IF NOT EXISTS idx_notification_status ON notification (status, next_attempt_at)`,
            `CREATE INDEX IF NOT EXISTS idx_notification_org ON notification (org_id, status)`,
        ],
    },
    {
        version: 9,
        statements: [
            // Planes de suscripción (docs §4.9): catálogo de planes con límites.
            // limits_json: { vehicles: 10, users: 5, locations: 2, storage_gb: 1, emails_per_month: 200 }
            `CREATE TABLE IF NOT EXISTS plan (
                code TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                limits_json TEXT NOT NULL,
                price_cents INTEGER NOT NULL DEFAULT 0,
                currency TEXT NOT NULL DEFAULT 'USD',
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`,

            // Suscripción de la organización a un plan.
            `CREATE TABLE IF NOT EXISTS subscription (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                plan_code TEXT NOT NULL REFERENCES plan(code),
                status TEXT NOT NULL DEFAULT 'trial', -- trial, active, past_due, cancelled
                provider TEXT, -- 'stripe', 'local', 'manual'
                provider_ref TEXT, -- subscription id en el proveedor
                trial_ends_at TEXT,
                current_period_start TEXT,
                current_period_end TEXT,
                cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`,
            `CREATE INDEX IF NOT EXISTS idx_subscription_org ON subscription (org_id, status)`,

            // Contadores de uso por período (mensual) para límites del plan.
            `CREATE TABLE IF NOT EXISTS usage_counter (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL REFERENCES organization(id),
                period_start TEXT NOT NULL, -- YYYY-MM-01
                period_end TEXT NOT NULL,   -- YYYY-MM-31
                vehicles INTEGER NOT NULL DEFAULT 0,
                users INTEGER NOT NULL DEFAULT 0,
                locations INTEGER NOT NULL DEFAULT 0,
                storage_bytes INTEGER NOT NULL DEFAULT 0,
                emails_sent INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                UNIQUE (org_id, period_start)
            )`,
            `CREATE INDEX IF NOT EXISTS idx_usage_org_period ON usage_counter (org_id, period_start)`,

            // Planes precargados (idempotentes).
            `INSERT INTO plan (code, name, limits_json, price_cents, currency, active, created_at, updated_at) VALUES
                ('free', 'Gratuito', '{"vehicles": 3, "users": 1, "locations": 1, "storage_gb": 0.5, "emails_per_month": 50}', 0, 'USD', 1, '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'),
                ('starter', 'Starter', '{"vehicles": 25, "users": 3, "locations": 2, "storage_gb": 2, "emails_per_month": 200}', 1900, 'USD', 1, '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'),
                ('pro', 'Professional', '{"vehicles": 100, "users": 10, "locations": 5, "storage_gb": 10, "emails_per_month": 1000}', 4900, 'USD', 1, '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'),
                ('business', 'Business', '{"vehicles": 500, "users": 25, "locations": 10, "storage_gb": 50, "emails_per_month": 5000}', 14900, 'USD', 1, '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z'),
                ('enterprise', 'Enterprise', '{"vehicles": 2000, "users": 100, "locations": 50, "storage_gb": 200, "emails_per_month": 20000}', 49900, 'USD', 1, '2024-01-01T00:00:00Z', '2024-01-01T00:00:00Z')
                ON CONFLICT (code) DO NOTHING`,
        ],
    },
];

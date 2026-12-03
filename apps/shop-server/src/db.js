/**
 * Apertura y migración de la base (SQLite con `node:sqlite`, sin dependencias).
 *
 * El módulo de datos es el ÚNICO que filtra por `org_id`; aquí solo vive la
 * infraestructura: apertura, migraciones versionadas y transacciones.
 */
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, SCHEMA_VERSION } from './schema.js';

export const nowIso = () => new Date().toISOString();

export function openDatabase(file = ':memory:') {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys = ON');
    if (file && file !== ':memory:') {
        db.exec('PRAGMA journal_mode = WAL');
    }
    migrate(db);
    return db;
}

/** Aplica migraciones pendientes; seguro de ejecutar en cada arranque. */
export function migrate(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migration (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
    )`);

    const applied = new Set(
        db.prepare('SELECT version FROM schema_migration').all().map(r => Number(r.version)),
    );

    for (const migration of MIGRATIONS) {
        if (applied.has(migration.version)) continue;
        db.exec('BEGIN IMMEDIATE');
        try {
            for (const statement of migration.statements) db.exec(statement);
            if (typeof migration.seed === 'function') migration.seed(db, nowIso());
            db.prepare('INSERT INTO schema_migration (version, applied_at) VALUES (?, ?)')
                .run(migration.version, nowIso());
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }
    return SCHEMA_VERSION;
}

export function schemaVersion(db) {
    const row = db.prepare('SELECT MAX(version) AS v FROM schema_migration').get();
    return Number(row?.v ?? 0);
}

/** Envuelve un lote de escrituras en una transacción. */
export function transaction(db, fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = fn();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

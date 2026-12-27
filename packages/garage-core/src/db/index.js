/**
 * Adaptadores de base de datos de Garage.
 *
 * Contrato único (los métodos pueden ser síncronos o devolver promesas; el
 * llamador usa `await` siempre):
 *
 *   db.dialect                 'sqlite' | 'postgres'
 *   db.prepare(sql)            → { all(...), get(...), run(...) }
 *   db.exec(sql)               → ejecuta DDL/scripts
 *   db.transaction(fn)         → fn(dbTx); commit o rollback
 *   db.close()
 *
 * El SQL se escribe con `?` en el núcleo. SQLite los consume nativos y
 * Sequelize/Postgres los convierte a `$n` con `replacements`, así que la
 * misma consulta sirve en ambos motores. Las diferencias que no cubre `?`
 * (funciones de fecha, `rowid`, `INSERT OR IGNORE`) se evitan en el SQL del
 * núcleo, no se parchean aquí.
 */
import { MIGRATIONS, SCHEMA_VERSION } from '../schema.js';

export const nowIso = () => new Date().toISOString();

/** Aplica las migraciones pendientes sobre un adaptador ya abierto. */
export async function migrate(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migration (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
    )`);

  const rows = await db.prepare('SELECT version FROM schema_migration').all();
  const applied = new Set(rows.map((row) => Number(row.version)));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.transaction(async (tx) => {
      for (const statement of migration.statements) await tx.exec(statement);
      if (typeof migration.seed === 'function') await migration.seed(tx, nowIso());
      await tx
        .prepare('INSERT INTO schema_migration (version, applied_at) VALUES (?, ?)')
        .run(migration.version, nowIso());
    });
  }
  return SCHEMA_VERSION;
}

export async function schemaVersion(db) {
  const row = await db.prepare('SELECT MAX(version) AS v FROM schema_migration').get();
  return Number(row?.v ?? 0);
}

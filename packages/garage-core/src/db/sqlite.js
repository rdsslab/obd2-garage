/**
 * Adaptador SQLite. Usa `node:sqlite` (DatabaseSync) inyectado por el
 * llamador para que el paquete no dependa de un builtin en el bundle de
 * OpenFusionAPI.
 *
 * `node:sqlite` es síncrono; el adaptador devuelve los valores directamente.
 * `await` sobre un valor no-promesa es válido, así que el mismo código de
 * negocio funciona con SQLite y con Postgres.
 */
export function createSqliteAdapter(DatabaseSync, { file = ':memory:' } = {}) {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  if (file && file !== ':memory:') raw.exec('PRAGMA journal_mode = WAL');

  let transactionTail = Promise.resolve();

  const adapter = {
    dialect: 'sqlite',
    raw,
    prepare(sql) {
      const statement = raw.prepare(String(sql));
      return {
        all: (...params) => statement.all(...params),
        get: (...params) => statement.get(...params),
        run: (...params) => statement.run(...params),
      };
    },
    exec(sql) {
      raw.exec(String(sql));
    },
    /**
     * Serializa transacciones: aunque SQLite es síncrono, un `fn` async puede
     * ceder el turno a otra petición a mitad de transacción.
     */
    transaction(fn) {
      const run = transactionTail.then(async () => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(adapter);
          raw.exec('COMMIT');
          return result;
        } catch (error) {
          try { raw.exec('ROLLBACK'); } catch { /* transacción ya cerrada */ }
          throw error;
        }
      });
      transactionTail = run.then(() => undefined, () => undefined);
      return run;
    },
    close() {
      raw.close();
    },
  };

  return adapter;
}

/** Abre y deja el esquema al día. */
export async function openSqliteDatabase(DatabaseSync, options = {}) {
  const db = createSqliteAdapter(DatabaseSync, options);
  const { migrate } = await import('./index.js');
  await migrate(db);
  return db;
}

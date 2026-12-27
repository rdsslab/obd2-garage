/**
 * Apertura de la base de Garage dentro de un handler de OpenFusionAPI.
 *
 * El sandbox expone `sequelize` (instancia de la plataforma) y su constructor.
 * Cada request abre su propia conexión lógica a la base de Garage, que es una
 * base SEPARADA de la de OpenFusionAPI. Se cierra siempre en `finally`.
 */
import { createPostgresAdapter } from '../db/postgres.js';
import { createSqliteAdapter } from '../db/sqlite.js';

const SQLITE_URL_RE = /^(sqlite|file):/;

export function openGarageDb(sequelize, config) {
    if (!config?.dbUrl) {
        throw new Error('Falta la AppVar GARAGE_DB_URL');
    }
    if (SQLITE_URL_RE.test(config.dbUrl)) {
        // Solo en pruebas locales: el sandbox de OpenFusionAPI no expone
        // DatabaseSync, así que en producción esto nunca se alcanza.
        const DatabaseSync = sequelize?.DatabaseSync;
        if (!DatabaseSync) {
            throw new Error('GARAGE_DB_URL apunta a SQLite pero falta DatabaseSync inyectado');
        }
        const file = config.dbUrl.replace(SQLITE_URL_RE, '') || ':memory:';
        return createSqliteAdapter(DatabaseSync, { file });
    }
    const Sequelize = sequelize?.Sequelize ?? sequelize;
    return createPostgresAdapter({ Sequelize }, {
        url: config.dbUrl,
        pool: { max: 2, min: 0 },
    });
}

/** Abre la base, ejecuta `fn` y cierra. */
export async function withDatabase(sequelize, config, fn) {
    const db = openGarageDb(sequelize, config);
    try {
        return await fn(db);
    } finally {
        await db.close();
    }
}

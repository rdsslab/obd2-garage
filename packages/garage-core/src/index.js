/**
 * @obd2/garage-core
 *
 * Núcleo de negocio del taller, independiente del transporte HTTP y del
 * framework. Lo consumen:
 *   - `apps/shop-server` (servidor local/autoalojado)
 *   - `apps/obd2-garage` (build de endpoints para OpenFusionAPI)
 *
 * No importa `node:http`, Fastify ni OpenFusionAPI. El acceso a base entra por
 * un adaptador (`src/db`) y las reglas puras viven en `@obd2/shop-core`.
 */
export {
    HttpError,
    unauthorized, forbidden, notFound, conflict,
    badRequest, payloadTooLarge, tooManyRequests,
} from './errors.js';

export {
    hashPassword, verifyPassword,
    signJwt, verifyJwt, bearerToken,
} from './auth.js';

export { MIGRATIONS, SCHEMA_VERSION } from './schema.js';

export {
    toSnake, toCamel, plain, mapRow, buildAssignments, addMonths,
} from './data-utils.js';

export { nowIso, migrate, schemaVersion } from './db/index.js';
export { createSqliteAdapter, openSqliteDatabase } from './db/sqlite.js';
export { createPostgresAdapter } from './db/postgres.js';

export {
    isLink, readableVehicle, assertLinkVehicleBody,
    assertLinkPermission, vehicleListFilters,
} from './access.js';

export { createApp, createStore, transaction, nowIso as appNowIso } from './app/index.js';
export { runGarageRoute } from './runtime/route.js';

export * from './operations/index.js';

export { appVar, garageConfig } from './runtime/config.js';
export { openGarageDb, withDatabase } from './runtime/database.js';

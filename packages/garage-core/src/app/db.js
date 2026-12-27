/**
 * Infraestructura de base para la app de dominio de Garage (asíncrona).
 *
 * A diferencia del antiguo servidor SQLite, aquí las consultas y transacciones
 * son asíncronas y portables entre el adaptador SQLite de tests y el adaptador
 * Postgres inyectado por el sandbox de OpenFusionAPI.
 */
import { nowIso, schemaVersion } from '../db/index.js';

export { nowIso, schemaVersion };

/**
 * Ejecuta `fn` dentro de una transacción del adaptador.
 *
 * El adaptador enlaza sus sentencias a la transacción activa mediante
 * AsyncLocalStorage, de modo que el código de dominio puede seguir usando
 * `db.prepare(...)` y `store` sin pasar `tx` a cada función.
 */
export function transaction(db, fn) {
    return db.transaction(async (tx) => fn(tx));
}

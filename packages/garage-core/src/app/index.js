/**
 * Punto de entrada de la app de dominio de Garage (asíncrona y portable).
 *
 * La usan:
 *  - el runtime de OpenFusionAPI (`src/runtime/route.js`), que traduce cada
 *    endpoint nativo en una llamada a `runGarageRoute`;
 *  - las pruebas (`test/app/helpers.js`), que la montan sobre HTTP real.
 */
export { createApp } from './app.js';
export { createStore } from './data.js';
export { transaction, nowIso, schemaVersion } from './db.js';
export { migrate } from '../db/index.js';

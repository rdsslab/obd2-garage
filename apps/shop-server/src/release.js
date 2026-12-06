/**
 * Script de release para Heroku: ejecuta migraciones al hacer deploy.
 * Se llama desde Procfile: `release: node apps/shop-server/src/release.js`
 */
import { loadConfig, resolveJwtKey } from './config.js';
import { openDatabase } from './db.js';

const config = loadConfig();
const jwtKey = resolveJwtKey(config);
const db = openDatabase(config.dbFile);

console.log('[release] Ejecutando migraciones...');
console.log('[release] Base de datos:', config.dbFile);
console.log('[release] Esquema objetivo:', config.schemaVersion);

// Verificar versión actual
const current = db.prepare('SELECT MAX(version) AS v FROM schema_migration').get();
console.log('[release] Versión actual:', current?.v ?? 0);

// Las migraciones se aplican automáticamente en openDatabase()
console.log('[release] Migraciones completadas.');

// Verificar salud
const health = db.prepare(`SELECT * FROM organization LIMIT 1`).get();
if (health) {
    console.log('[release] Organización:', health.name, '(', health.slug, ')');
}

db.close();
console.log('[release] OK');
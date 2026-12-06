/**
 * Worker independiente para jobs en segundo plano (Heroku worker dyno / Docker).
 * Separa notification-dispatch y maintenance-reminders del proceso web.
 *
 * Uso:
 *   node apps/shop-server/src/worker.js
 *
 * En Heroku: `heroku ps:scale worker=1` (requiere Procfile con worker:)
 * En Docker:  docker compose --profile worker up -d
 */
import { loadConfig, resolveJwtKey } from './config.js';
import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { startJobs } from './jobs.js';

const config = loadConfig();
const jwtKey = resolveJwtKey(config);
const db = openDatabase(config.dbFile);
const app = createApp({ db, config, jwtKey });

console.log('[worker] Iniciando jobs en segundo plano...');
console.log('[worker] Base:', config.dbFile);
console.log('[worker] Intervalo notification-dispatch: 5 min');
console.log('[worker] maintenance-reminders: diario 06:00');

const jobs = startJobs({
    store: app.store,
    db,
    config,
    log: (level, msg, err) => {
        const prefix = `[worker:${level}]`;
        if (level === 'error') console.error(prefix, msg, err?.stack ?? err ?? '');
        else console.log(prefix, msg);
    },
    intervalMs: 5 * 60 * 1000,
});

// Manejo de señales para apagado limpio
const shutdown = (signal) => {
    console.log(`[worker] Recibido ${signal}; cerrando jobs...`);
    jobs.stop();
    try { db.close(); } catch { /* ya cerrada */ }
    process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Mantener proceso vivo
setInterval(() => {}, 1000 * 60 * 60); // 1 hora
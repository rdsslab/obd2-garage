/**
 * Arranque del servidor del taller.
 *
 *   node src/index.js                    → :memory: (demo) o DB_FILE
 *   DB_FILE=data/shop.sqlite3 PORT=8787 node src/index.js
 *
 * Sirve dos cosas en el mismo puerto:
 *  - la PWA de taller (carpeta `public/`, misma-origen, nunca en GitHub Pages);
 *  - la API bajo `/api/obd2-garage/...`.
 *
 * Variables: ver src/config.js. JWT_KEY es obligatoria en producción.
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, resolveJwtKey } from './config.js';
import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { createStatic } from './static.js';
import { startJobs } from './jobs.js';

const level = (levelName, message, error) => {
    const line = `[${new Date().toISOString()}] ${levelName.toUpperCase()} ${message}`;
    if (levelName === 'error') console.error(line, error?.stack ?? error ?? '');
    else console.log(line);
};

const config = loadConfig();
const jwtKey = resolveJwtKey(config);
const db = openDatabase(config.dbFile);
const app = createApp({ db, config, jwtKey });

// Jobs recurrentes (notification-dispatch + maintenance-reminders)
const jobs = startJobs({ store: app.store, db, config, log: app.log });

const publicDir = process.env.SHOP_PUBLIC_DIR
    || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
// Módulos puros de shop-core servidos al navegador (sin paso de compilación).
const shopCoreSrc = path.dirname(fileURLToPath(import.meta.resolve('@obd2/shop-core')));
const serveStatic = createStatic({
    root: publicDir,
    mounts: [{ prefix: 'vendor/shop-core', dir: shopCoreSrc }],
    log: level,
});

const server = http.createServer((req, res) => {
    Promise.resolve(serveStatic(req, res))
        .then((handled) => (handled ? undefined : app.handle(req, res)))
        .catch((error) => {
            level('error', 'fallo no controlado en el enrutador', error);
            if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            }
            res.end(JSON.stringify({ error: 'Error interno', code: 'internal_error' }));
        });
});

server.listen(config.port, config.host, () => {
    level('info', `OBD2 Garage taller escuchando en http://${config.host}:${config.port}`);
    level('info', `Base: ${config.dbFile} | registro: ${config.allowRegistration ? 'abierto' : 'cerrado'} | CORS: ${config.corsOrigins.join(', ') || 'cerrado'} | PWA: ${publicDir}`);
});

const shutdown = (signal) => {
    level('info', `Recibido ${signal}; cerrando`);
    server.close(() => {
        try { db.close(); } catch { /* ya cerrada */ }
        process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

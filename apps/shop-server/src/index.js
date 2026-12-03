/**
 * Arranque del servidor del taller.
 *
 *   node src/index.js                    → :memory: (demo) o DB_FILE
 *   DB_FILE=data/shop.sqlite3 PORT=8787 node src/index.js
 *
 * Variables: ver src/config.js. JWT_KEY es obligatorio en producción.
 */
import http from 'node:http';
import { loadConfig, resolveJwtKey } from './config.js';
import { openDatabase } from './db.js';
import { createApp } from './app.js';

const config = loadConfig();
const jwtKey = resolveJwtKey(config);
const db = openDatabase(config.dbFile);
const app = createApp({ db, config, jwtKey });

const level = (levelName, message, error) => {
    const line = `[${new Date().toISOString()}] ${levelName.toUpperCase()} ${message}`;
    if (levelName === 'error') console.error(line, error?.stack ?? error ?? '');
    else console.log(line);
};

const server = http.createServer((req, res) => {
    app.handle(req, res).catch((error) => {
        level('error', 'fallo no controlado en el enrutador', error);
        if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        }
        res.end(JSON.stringify({ error: 'Error interno', code: 'internal_error' }));
    });
});

server.listen(config.port, config.host, () => {
    level('info', `OBD2 Garage taller escuchando en http://${config.host}:${config.port}`);
    level('info', `Base: ${config.dbFile} | registro: ${config.allowRegistration ? 'abierto' : 'cerrado'} | CORS: ${config.corsOrigins.join(', ') || 'cerrado'}`);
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

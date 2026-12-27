/**
 * Banco de pruebas del dominio asíncrono de Garage: SQLite en memoria + app real
 * sobre HTTP (idéntica a la que se ejecuta dentro del sandbox de OpenFusionAPI).
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteAdapter } from '../../src/db/sqlite.js';
import { createStore } from '../../src/app/data.js';
import { createApp } from '../../src/app/app.js';
import { hashPassword } from '../../src/auth.js';

export const JWT_KEY = 'clave-de-pruebas-suficientemente-larga-0123456789';
export const BASE = '/api/obd2-garage';

export const testConfig = {
    env: 'test',
    host: '127.0.0.1',
    port: 0,
    dbFile: ':memory:',
    schemaVersion: 1,
    jwtKey: JWT_KEY,
    jwtTtlSeconds: 3600,
    allowRegistration: true,
    corsOrigins: [],
    maxBodyBytes: 1024 * 1024,
    loginAttemptsPerMinute: 20,
    purgeBatchSize: 1000,
};

export async function startApp({ config = {} } = {}) {
    const merged = { ...testConfig, ...config };
    const db = createSqliteAdapter(DatabaseSync, { file: ':memory:' });
    await db.exec(`CREATE TABLE IF NOT EXISTS schema_migration (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`);
    const { migrate } = await import('../../src/db/index.js');
    await migrate(db);
    const app = createApp({
        db, config: merged, jwtKey: config.jwtKey ?? JWT_KEY,
        log: config.quietLog === false ? (level, msg, err) => console[level === 'error' ? 'error' : 'log'](msg, err ?? '') : () => {},
    });
    const server = http.createServer((req, res) => {
        Promise.resolve(app.handle(req, res)).catch(error => {
            console.error('[helpers] error en handle:', error);
            res.writeHead(500);
            res.end(String(error?.stack ?? error));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    const call = async (method, path, { token = null, org = null, body, headers = {} } = {}) => {
        const res = await fetch(base + BASE + path, {
            method,
            headers: {
                ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
                ...(token ? { authorization: `Bearer ${token}` } : {}),
                ...(org ? { 'x-org-id': org } : {}),
                ...headers,
            },
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
    };

    return { db, app, server, base, call, store: app.store, config: merged, close: () => new Promise(r => server.close(r)) };
}

/** Registra un taller nuevo y devuelve { token, orgId, userId }. */
export async function createShop(call, name = 'Taller Uno', extra = {}) {
    const email = extra.email ?? `${crypto.randomUUID().slice(0, 8)}@taller.test`;
    const res = await call('POST', '/auth/register', {
        body: { email, password: extra.password ?? 'clave-segura-1', name: extra.ownerName ?? 'Dueño', orgName: name, ...extra.org },
    });
    if (res.status !== 200) throw new Error(`registro falló: ${JSON.stringify(res.body)}`);
    return {
        token: res.body.token,
        orgId: res.body.org.id,
        userId: res.body.user.id,
        email,
        password: extra.password ?? 'clave-segura-1',
    };
}

/** Añade un miembro a la organización y devuelve sus credenciales. */
export async function addMember(call, { token, orgId }, role, extra = {}) {
    const email = extra.email ?? `${crypto.randomUUID().slice(0, 8)}@miembro.test`;
    const password = extra.password ?? 'clave-miembro-1';
    const res = await call('POST', '/members', {
        token, org: orgId,
        body: { email, password, role, name: extra.name ?? null },
    });
    if (res.status !== 200) throw new Error(`addMember falló: ${JSON.stringify(res.body)}`);
    const login = await call('POST', '/auth/login', { body: { email, password } });
    if (login.status !== 200) throw new Error(`login de miembro falló: ${JSON.stringify(login.body)}`);
    return { token: login.body.token, userId: res.body.user.id, membershipId: res.body.membership.id, email };
}

/** Usuario cliente (rol customer) con ficha de cliente y vehículo vinculado. */
export async function addCustomerUser(store, orgId, { email, passwordHash } = {}) {
    const userId = crypto.randomUUID();
    const at = new Date().toISOString();
    await store.db.prepare('INSERT INTO app_user (id, email, password_hash, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(userId, email, passwordHash ?? hashPassword('clave-cliente-1'), 'Cliente', at, at);
    await store.db.prepare('INSERT INTO membership (id, org_id, user_id, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), orgId, userId, 'customer', 'active', at, at);
    const customerId = crypto.randomUUID();
    await store.db.prepare('INSERT INTO customer (id, org_id, name, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(customerId, orgId, 'Cliente Prueba', userId, at, at);
    return { userId, customerId, email };
}

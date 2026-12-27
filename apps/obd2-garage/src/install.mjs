#!/usr/bin/env node
/**
 * Instalador idempotente del stack Garage sobre OpenFusionAPI.
 *
 * Hace, en orden y sin destruir nada:
 *  1. espera a que la plataforma responda;
 *  2. inicia sesión con la cuenta de aprovisionamiento (`OFAPI_ADMIN_USER` /
 *     `OFAPI_ADMIN_PASSWORD`) y obtiene el bearer de plataforma;
 *  3. restaura el backup de la app (`dist/garage.app.json`) con
 *     `POST /api/system/app/backup/prd` (upsert por claves naturales);
 *  4. llama a `POST /api/obd2-garage/db/init/prd` con `X-Garage-Job-Token`
 *     (migraciones + seed demo opcional).
 *
 * Uso:
 *   node src/install.mjs [--base http://127.0.0.1:3000] [--backup ruta.json]
 *                        [--seed] [--user admin] [--password ...]
 *
 * Variables: OFAPI_BASE_URL, OFAPI_ADMIN_USER, OFAPI_ADMIN_PASSWORD,
 * GARAGE_JOB_TOKEN, GARAGE_APP_BACKUP, GARAGE_SEED_DEMO.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');

const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : undefined;
};

const baseUrl = String(arg('--base') ?? process.env.OFAPI_BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const backupFile = path.resolve(arg('--backup') ?? process.env.GARAGE_APP_BACKUP
    ?? path.join(appDir, 'dist', 'garage.app.json'));
const seed = process.argv.includes('--seed') || process.env.GARAGE_SEED_DEMO === 'true';
const user = String(arg('--user') ?? process.env.OFAPI_ADMIN_USER ?? 'admin');
const password = String(arg('--password') ?? process.env.OFAPI_ADMIN_PASSWORD ?? '');
const jobToken = String(process.env.GARAGE_JOB_TOKEN ?? '');

const wait = async (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const json = async (response) => {
    const text = await response.text();
    try {
        return text ? JSON.parse(text) : null;
    } catch {
        return { raw: text };
    }
};

const login = async () => {
    if (!password) throw new Error('Falta la contraseña de aprovisionamiento (OFAPI_ADMIN_PASSWORD o --password)');
    // La plataforma autentica por HTTP Basic (ver LoginRequest en la GUI).
    const basic = Buffer.from(`${user}:${password}`, 'utf8').toString('base64');
    const response = await fetch(`${baseUrl}/api/system/system/login/prd`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Basic ${basic}` },
        body: JSON.stringify({}),
    });
    const data = await json(response);
    const token = data?.token ?? data?.data?.token ?? null;
    if (!response.ok || !token) {
        throw new Error(`Login de plataforma falló (${response.status}): ${JSON.stringify(data).slice(0, 300)}`);
    }
    return token;
};

const restore = async (token, backup) => {
    const response = await fetch(`${baseUrl}/api/system/app/backup/prd`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(backup),
    });
    const data = await json(response);
    if (!response.ok) {
        throw new Error(`Restore falló (${response.status}): ${JSON.stringify(data).slice(0, 400)}`);
    }
    return data;
};

const dbInit = async () => {
    const headers = { 'content-type': 'application/json' };
    if (jobToken) headers['x-garage-job-token'] = jobToken;
    const response = await fetch(`${baseUrl}/api/obd2-garage/db/init/prd`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ seed }),
    });
    const data = await json(response);
    if (!response.ok) {
        throw new Error(`db/init falló (${response.status}): ${JSON.stringify(data).slice(0, 400)}`);
    }
    return data;
};

const health = async () => {
    const response = await fetch(`${baseUrl}/api/obd2-garage/health/prd`);
    return { status: response.status, data: await json(response) };
};

const main = async () => {
    console.log(`[install] base=${baseUrl} backup=${backupFile} seed=${seed}`);
    let lastError;
    for (let attempt = 1; attempt <= 60; attempt += 1) {
        try {
            const response = await fetch(`${baseUrl}/api/obd2-garage/health/prd`);
            if (response.status < 502) break;
            lastError = new Error(`health ${response.status}`);
        } catch (error) {
            lastError = error;
        }
        await wait(2000);
    }
    if (lastError) throw lastError;

    const token = await login();
    console.log('[install] sesión de plataforma obtenida');

    const backup = JSON.parse(await readFile(backupFile, 'utf8'));
    const restored = await restore(token, backup);
    console.log('[install] app restaurada:', JSON.stringify(restored).slice(0, 200));

    const init = await dbInit();
    console.log('[install] db/init:', JSON.stringify(init).slice(0, 300));

    const status = await health();
    console.log('[install] health:', status.status, JSON.stringify(status.data).slice(0, 200));
};

main().catch((error) => {
    console.error('[install] error:', error?.message ?? error);
    process.exit(1);
});

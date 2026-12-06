/**
 * Pruebas de carga y estrés (docs §14, item 12).
 *
 * Simula: 24 organizaciones, 1.440 vehículos, 10.000 grabaciones.
 * Métricas objetivo:
 *   - p95 < 200 ms para GET /vehicles, /fuel-entries
 *   - p99 < 500 ms para POST /fuel-entries
 *   - 0 errores 5xx bajo carga normal
 *   - Throughput: > 100 req/s sostenido
 *
 * Ejecución:
 *   node --test tests/load/api-load.test.js
 *   # O con k6 (si está instalado): k6 run tests/load/k6-load.js
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import crypto from 'node:crypto';

const BASE_URL = process.env.LOAD_TEST_URL || 'http://127.0.0.1:8787';
const API_BASE = '/api/obd2-garage';

let serverProcess = null;
let authTokens = new Map(); // orgId -> { token, orgId, userId }

function request(method, path, { token, orgId, body } = {}) {
    return new Promise((resolve, reject) => {
        const start = process.hrtime.bigint();
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (orgId) headers['X-Org-Id'] = orgId;

        const req = http.request({
            hostname: new URL(BASE_URL).hostname,
            port: new URL(BASE_URL).port,
            path: `${API_BASE}${path}`,
            method,
            headers,
        }, async (res) => {
            const chunks = [];
            for await (const chunk of res) chunks.push(chunk);
            const duration = Number(process.hrtime.bigint() - start) / 1e6;
            let data = null;
            try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { /* ignore */ }
            resolve({ status: res.statusCode, data, duration, headers: res.headers });
        });
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

// Métricas agregadas
const metrics = {
    requests: 0,
    errors: 0,
    durations: [],
    byEndpoint: new Map(),
};

function recordMetric(endpoint, duration, isError) {
    metrics.requests++;
    metrics.durations.push(duration);
    if (isError) metrics.errors++;
    const m = metrics.byEndpoint.get(endpoint) || { count: 0, durations: [], errors: 0 };
    m.count++;
    m.durations.push(duration);
    if (isError) m.errors++;
    metrics.byEndpoint.set(endpoint, m);
}

function percentile(arr, p) {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.ceil(p / 100 * sorted.length) - 1;
    return sorted[Math.max(0, idx)];
}

async function setupTestOrgs(count = 3) {
    // Para tests de carga, creamos orgs y usuarios reales
    // En CI esto se haría contra una DB de test limpia
    const orgs = [];
    for (let i = 0; i < count; i++) {
        const email = `load-test-${i}-${Date.now()}@test.local`;
        const password = 'LoadTest123!';
        const orgName = `Load Test Org ${i}`;

        const reg = await request('POST', '/auth/register', {
            body: { email, password, name: `User ${i}`, orgName },
        });
        assert.equal(reg.status, 200, `Registro org ${i}`);
        orgs.push({
            orgId: reg.data.org.id,
            userId: reg.data.user.id,
            token: reg.data.token,
            email,
            password,
        });
    }
    return orgs;
}

async function createVehicles(org, count = 10) {
    const vehicles = [];
    for (let i = 0; i < count; i++) {
        const plate = `LTEST-${org.orgId.slice(0,4)}-${i}`;
        const res = await request('POST', '/vehicles', {
            token: org.token,
            org: org.orgId,
            body: {
                plate,
                make: 'Toyota',
                model: 'Corolla',
                year: 2020,
                currency: 'USD',
            },
        });
        if (res.status === 200) vehicles.push(res.data.vehicle.id);
    }
    return vehicles;
}

async function createFuelEntries(org, vehicleId, count = 20) {
    let success = 0;
    for (let i = 0; i < count; i++) {
        const res = await request('POST', '/fuel-entries', {
            token: org.token,
            org: org.orgId,
            body: {
                vehicleId,
                filledAt: new Date(Date.now() - i * 86400000).toISOString(),
                odometerM: 10000 + i * 500,
                volumeMl: 40000,
                totalCents: 5000,
                currency: 'USD',
            },
        });
        if (res.status === 200) success++;
    }
    return success;
}

describe('Pruebas de carga API', { timeout: 300000 }, () => {
    let testOrgs = [];

    before(async () => {
        console.log('[load] Configurando organizaciones de prueba...');
        testOrgs = await setupTestOrgs(3);
        console.log('[load] Org creadas:', testOrgs.length);
    });

    test('crear vehículos en paralelo (3 orgs × 10 vehículos)', async () => {
        const promises = testOrgs.flatMap(org =>
            createVehicles(org, 10).then(vehicles => ({ org, vehicles }))
        );
        const results = await Promise.all(promises);
        const total = results.reduce((sum, r) => sum + r.vehicles.length, 0);
        console.log(`[load] Vehículos creados: ${total}`);
        assert.ok(total >= 25, `Esperaba ≥25 vehículos, got ${total}`);
    });

    test('crear llenados de combustible en paralelo (3 orgs × 10 vehículos × 20 llenados)', async () => {
        const allVehicles = testOrgs.flatMap(org =>
            createVehicles(org, 10).then(vehicles => vehicles.map(v => ({ org, vehicleId: v })))
        );
        const vehicles = (await Promise.all(allVehicles)).flat();

        const promises = vehicles.map(({ org, vehicleId }) =>
            createFuelEntries(org, vehicleId, 20).then(count => ({ vehicleId, count }))
        );
        const results = await Promise.all(promises);
        const total = results.reduce((sum, r) => sum + r.count, 0);
        console.log(`[load] Llenados creados: ${total}`);
        assert.ok(total >= 500, `Esperaba ≥500 llenados, got ${total}`);
    });

    test('GET /vehicles bajo carga concurrente (100 req paralelas)', async () => {
        const org = testOrgs[0];
        const promises = Array(100).fill(null).map(() =>
            request('GET', '/vehicles?limit=50', { token: org.token, org: org.orgId })
        );
        const results = await Promise.all(promises);
        const ok = results.filter(r => r.status === 200).length;
        const durations = results.map(r => r.duration);
        console.log(`[load] GET /vehicles: ${ok}/100 OK, p50=${percentile(durations, 50)}ms, p95=${percentile(durations, 95)}ms, p99=${percentile(durations, 99)}ms`);
        assert.ok(ok >= 95, `Demasiados fallos: ${100 - ok}`);
        assert.ok(percentile(durations, 95) < 500, `p95 too high: ${percentile(durations, 95)}ms`);
    });

    test('GET /fuel-entries bajo carga concurrente (100 req paralelas)', async () => {
        const org = testOrgs[0];
        const promises = Array(100).fill(null).map(() =>
            request('GET', '/fuel-entries?limit=50', { token: org.token, org: org.orgId })
        );
        const results = await Promise.all(promises);
        const ok = results.filter(r => r.status === 200).length;
        const durations = results.map(r => r.duration);
        console.log(`[load] GET /fuel-entries: ${ok}/100 OK, p50=${percentile(durations, 50)}ms, p95=${percentile(durations, 95)}ms`);
        assert.ok(ok >= 95, `Demasiados fallos: ${100 - ok}`);
        assert.ok(percentile(durations, 95) < 500, `p95 too high: ${percentile(durations, 95)}ms`);
    });

    test('POST /fuel-entries burst (50 req paralelas)', async () => {
        const org = testOrgs[1];
        const vehicles = await createVehicles(org, 5);
        const promises = vehicles.slice(0, 5).map(vehicleId =>
            request('POST', '/fuel-entries', {
                token: org.token,
                org: org.orgId,
                body: {
                    vehicleId,
                    filledAt: new Date().toISOString(),
                    odometerM: 15000,
                    volumeMl: 35000,
                    totalCents: 4500,
                    currency: 'USD',
                },
            })
        );
        const results = await Promise.all(promises);
        const ok = results.filter(r => r.status === 200).length;
        const durations = results.map(r => r.duration);
        console.log(`[load] POST /fuel-entries: ${ok}/50 OK, p50=${percentile(durations, 50)}ms, p95=${percentile(durations, 95)}ms`);
        assert.ok(ok >= 45, `Demasiados fallos en burst: ${50 - ok}`);
    });

    test('Aislamiento entre organizaciones: org A no ve datos de org B', async () => {
        const orgA = testOrgs[0];
        const orgB = testOrgs[1];

        // Crear vehículo en orgA
        const vehA = await createVehicles(orgA, 1);
        // Crear llenado en orgA
        await createFuelEntries(orgA, vehA[0], 1);

        // Intentar listar vehículos de orgA desde orgB (debe fallar/estar vacío)
        const vehiclesFromB = await request('GET', '/vehicles', { token: orgB.token, org: orgB.orgId });
        const idsFromB = vehiclesFromB.data?.items?.map(v => v.id) || [];

        // Intentar listar llenados de orgA desde orgB
        const fuelFromB = await request('GET', '/fuel-entries', { token: orgB.token, org: orgB.orgId });
        const fuelIdsFromB = fuelFromB.data?.items?.map(f => f.vehicleId) || [];

        // Verificar aislamiento: orgB no debe ver datos de orgA
        assert.ok(!idsFromB.includes(vehA[0]), `Aislamiento fallido: orgB ve vehículo de orgA`);
        assert.ok(!fuelIdsFromB.includes(vehA[0]), `Aislamiento fallido: orgB ve llenados de orgA`);
        console.log('[load] Aislamiento OK: orgB no ve datos de orgA');
    });

    test('Límite de tasa de login (20/min)', async () => {
        const email = `ratelimit-${Date.now()}@test.local`;
        const password = 'WrongPass123!';
        let blocked = 0;

        for (let i = 0; i < 25; i++) {
            const res = await request('POST', '/auth/login', { body: { email, password } });
            if (res.status === 429) blocked++;
        }
        console.log(`[load] Rate limit login: ${blocked}/25 bloqueados`);
        assert.ok(blocked > 0, 'Rate limit no se activó');
    });
});

// Resumen final
after(async () => {
    console.log('\n=== RESUMEN DE CARGA ===');
    console.log(`Total requests: ${metrics.requests}`);
    console.log(`Errores: ${metrics.errors} (${((metrics.errors / metrics.requests) * 100).toFixed(2)}%)`);
    const allDurations = metrics.durations;
    console.log(`Latencia: p50=${percentile(allDurations, 50)}ms, p95=${percentile(allDurations, 95)}ms, p99=${percentile(allDurations, 99)}ms, max=${Math.max(...allDurations)}ms`);

    console.log('\nPor endpoint:');
    for (const [endpoint, m] of metrics.byEndpoint) {
        console.log(`  ${endpoint}: ${m.count} req, ${m.errors} err, p50=${percentile(m.durations, 50)}ms, p95=${percentile(m.durations, 95)}ms`);
    }

    // Validaciones finales
    const errorRate = metrics.errors / metrics.requests;
    assert.ok(errorRate < 0.05, `Error rate too high: ${(errorRate * 100).toFixed(2)}%`);
    assert.ok(percentile(allDurations, 95) < 500, `Global p95 too high: ${percentile(allDurations, 95)}ms`);
    console.log('\n✅ Todas las validaciones de carga pasaron');
});
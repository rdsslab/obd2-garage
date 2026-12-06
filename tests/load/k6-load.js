/**
 * k6 Load Test Script (docs §14, item 12)
 *
 * Ejecución:
 *   k6 run --vus 50 --duration 2m tests/load/k6-load.js
 *   k6 run --vus 100 --duration 5m -e BASE_URL=https://staging.obd2-garage.com tests/load/k6-load.js
 *
 * Requiere: k6 instalado (https://k6.io/docs/getting-started/installation/)
 */
import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate, Trend, Counter } from 'k6/metrics';

// Configuración
export const options = {
    stages: [
        { duration: '30s', target: 10 },  // Ramp up
        { duration: '1m', target: 50 },   // Carga sostenida
        { duration: '30s', target: 100 }, // Pico
        { duration: '1m', target: 50 },   // Carga sostenida
        { duration: '30s', target: 0 },   // Ramp down
    ],
    thresholds: {
        http_req_duration: ['p(95)<500', 'p(99)<1000'],
        http_req_failed: ['rate<0.05'],
        'checks': ['rate>0.95'],
    },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8787';
const API_BASE = '/api/obd2-garage';

// Métricas personalizadas
const loginErrors = new Rate('login_errors');
const vehicleCreateDuration = new Trend('vehicle_create_duration');
const fuelEntryDuration = new Trend('fuel_entry_duration');
const listVehiclesDuration = new Trend('list_vehicles_duration');
const isolationChecks = new Counter('isolation_checks');

// Helpers
function authHeaders(token, orgId) {
    const h = { 'Content-Type': 'application/json' };
    if (token) h.Authorization = `Bearer ${token}`;
    if (orgId) h['X-Org-Id'] = orgId;
    return h;
}

function randomPlate() {
    return `K6-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

// Variables globales para compartir entre VUs
const orgTokens = new Map();
const orgVehicles = new Map();

export function setup() {
    // Crear 3 organizaciones de prueba
    const orgs = [];
    for (let i = 0; i < 3; i++) {
        const email = `k6-load-${i}-${Date.now()}@test.local`;
        const password = 'LoadTest123!';
        const orgName = `k6 Load Org ${i}`;

        const reg = http.post(`${BASE_URL}${API_BASE}/auth/register`, JSON.stringify({
            email, password, name: `User ${i}`, orgName,
        }), { headers: { 'Content-Type': 'application/json' } });

        check(reg, { 'setup: registro ok': (r) => r.status === 200 });
        const data = reg.json();
        orgs.push({
            orgId: data.org.id,
            userId: data.user.id,
            token: data.token,
            email,
            password,
        });
    }
    return { orgs };
}

export default function (data) {
    const org = data.orgs[__VU % data.orgs.length];
    const headers = authHeaders(org.token, org.orgId);

    group('Autenticación y listados', () => {
        // GET /vehicles
        const vehiclesStart = new Date();
        const vehiclesRes = http.get(`${BASE_URL}${API_BASE}/vehicles?limit=50`, { headers });
        listVehiclesDuration.add(new Date() - vehiclesStart);
        check(vehiclesRes, { 'GET /vehicles 200': (r) => r.status === 200 });

        // GET /fuel-entries
        const fuelRes = http.get(`${BASE_URL}${API_BASE}/fuel-entries?limit=50`, { headers });
        check(fuelRes, { 'GET /fuel-entries 200': (r) => r.status === 200 });
    });

    group('Crear vehículo', () => {
        const plate = randomPlate();
        const createStart = new Date();
        const createRes = http.post(`${BASE_URL}${API_BASE}/vehicles`, JSON.stringify({
            plate,
            make: 'Toyota',
            model: 'Corolla',
            year: 2020,
            currency: 'USD',
        }), { headers });
        vehicleCreateDuration.add(new Date() - createStart);
        check(createRes, { 'POST /vehicles 200': (r) => r.status === 200 });

        if (createRes.status === 200) {
            const vehicle = createRes.json().vehicle;
            if (!orgVehicles.has(org.orgId)) orgVehicles.set(org.orgId, []);
            orgVehicles.get(org.orgId).push(vehicle.id);
        }
    });

    group('Crear llenado de combustible', () => {
        const vehicles = orgVehicles.get(org.orgId) || [];
        if (vehicles.length === 0) return;

        const vehicleId = vehicles[Math.floor(Math.random() * vehicles.length)];
        const fuelStart = new Date();
        const fuelRes = http.post(`${BASE_URL}${API_BASE}/fuel-entries`, JSON.stringify({
            vehicleId,
            filledAt: new Date().toISOString(),
            odometerM: 10000 + Math.floor(Math.random() * 50000),
            volumeMl: 40000,
            totalCents: 5000,
            currency: 'USD',
        }), { headers });
        fuelEntryDuration.add(new Date() - fuelStart);
        check(fuelRes, { 'POST /fuel-entries 200': (r) => r.status === 200 });
    });

    group('Aislamiento entre organizaciones', () => {
        // Verificar que no vemos vehículos de otras orgs
        const otherOrg = data.orgs[(__VU + 1) % data.orgs.length];
        const otherHeaders = authHeaders(otherOrg.token, otherOrg.orgId);
        const isolationRes = http.get(`${BASE_URL}${API_BASE}/vehicles?limit=50`, { headers: otherHeaders });
        check(isolationRes, {
            'Aislamiento: org distinta ve 0 o sus propios vehículos': (r) => {
                if (r.status !== 200) return false;
                const items = r.json().items || [];
                // No debe ver vehículos de la org actual
                return !items.some(v => orgVehicles.get(org.orgId)?.includes(v.id));
            },
        });
        isolationChecks.add(1);
    });

    sleep(Math.random() * 2 + 0.5); // 0.5-2.5s think time
}

export function teardown(data) {
    console.log('Load test completed');
}
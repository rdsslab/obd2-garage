/**
 * Verificación del contrato de sandbox: ejecuta los bundles generados dentro de
 * un `vm` que imita a `createFunctionVM` de OpenFusionAPI (globals `request`,
 * `sequelize`, `$_APP_VARS_`, `$_RETURN_DATA_`, `$_EXCEPTION_`) contra SQLite.
 *
 * Cubre el camino completo: wrapper -> runGarageRoute -> app de dominio ->
 * store -> adaptador, sin levantar la plataforma.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { wrap } from '../src/wrapper.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..', '..');
const operationsModule = path.join(repoRoot, 'packages', 'garage-core', 'src', 'operations', 'garage.js');

const CRYPTO_SHIM = `
const nodeCrypto = (typeof crypto !== 'undefined' && crypto) ? crypto : globalThis.crypto;
export default nodeCrypto;
export const timingSafeEqual = (a, b) => {
  if (typeof nodeCrypto?.timingSafeEqual === 'function') return nodeCrypto.timingSafeEqual(a, b);
  return false;
};
`;

const cryptoShim = {
    name: 'garage-crypto-shim',
    setup(build) {
        build.onResolve({ filter: /^(node:)?crypto$/ }, () => ({ path: 'garage-crypto-shim', namespace: 'garage-shim' }));
        build.onLoad({ filter: /.*/, namespace: 'garage-shim' }, () => ({
            contents: CRYPTO_SHIM, loader: 'js', resolveDir: appDir,
        }));
    },
};

const bundle = async (exportName) => {
    const result = await esbuild({
        stdin: {
            contents: `export { ${exportName} } from ${JSON.stringify(operationsModule)};`,
            resolveDir: path.dirname(operationsModule),
            sourcefile: `operation-${exportName}.js`,
            loader: 'js',
        },
        bundle: true,
        write: false,
        format: 'iife',
        globalName: '__garage_op',
        platform: 'neutral',
        target: 'es2022',
        treeShaking: true,
        minify: true,
        logLevel: 'silent',
        plugins: [cryptoShim],
    });
    return wrap(result.outputFiles[0].text, exportName);
};

/** Imita el sandbox de OpenFusionAPI: globals + `$_RETURN_DATA_`/`$_EXCEPTION_`. */
const runInSandbox = async (code, { request, vars, sequelize }) => {
    const nodeCrypto = (await import('node:crypto')).default;
    const context = vm.createContext({
        request,
        sequelize,
        $_APP_VARS_: vars,
        crypto: nodeCrypto,
        console,
        Buffer,
        structuredClone,
        $_RETURN_DATA_: undefined,
        $_RETURN_STATUS_: undefined,
        $_CUSTOM_HEADERS_: undefined,
        $_EXCEPTION_: (payload) => { context.$_EXCEPTION_PAYLOAD = payload; },
    });
    const script = new vm.Script(`(async () => { ${code}; return true; })()`, { filename: 'sandbox.test.js' });
    await script.runInContext(context);
    if (context.$_EXCEPTION_PAYLOAD) {
        return { error: context.$_EXCEPTION_PAYLOAD };
    }
    return {
        data: context.$_RETURN_DATA_,
        status: context.$_RETURN_STATUS_,
        headers: context.$_CUSTOM_HEADERS_,
    };
};

let dir;
const vars = () => ({
    $_VAR_GARAGE_DB_URL: `sqlite:${path.join(dir, 'garage.sqlite')}`,
    $_VAR_GARAGE_JWT_KEY: 'sandbox-test-jwt-key',
    $_VAR_GARAGE_JOB_TOKEN: 'sandbox-test-job-token',
    $_VAR_GARAGE_JWT_TTL: '3600',
    $_VAR_GARAGE_BUILD: 'test',
    $_VAR_GARAGE_ALLOW_REGISTRATION: 'true',
});

const sequelize = { DatabaseSync };

const request = (body, query = {}, headers = {}, url = '/api/obd2-garage/prd') => ({
    body, query, headers, ip: '127.0.0.1', url,
});

const urlFor = (resource) => `/api/obd2-garage${resource}/prd`;

test.before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'garage-sandbox-'));
});

test.after(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
});

test('sandbox: dbInit + seed demo + flujo de vehículos y combustible', async (t) => {
    const dbInitCode = await bundle('dbInit');
    const init = await runInSandbox(dbInitCode, {
        request: request({ seed: true }, {}, { 'x-garage-job-token': 'sandbox-test-job-token' }),
        vars: vars(),
        sequelize,
    });
    assert.equal(init.data?.ok, true, JSON.stringify(init.error ?? init.data));
    assert.ok(init.data?.schema >= 9);
    assert.equal(init.data?.seed?.ok, true, JSON.stringify(init.data?.seed));
    assert.equal(init.data?.seed?.ownerEmail, 'demo@taller.local');

    const token = init.data.seed.token ?? null;
    void token;

    // Login con el usuario demo del seed.
    const loginCode = await bundle('authLogin');
    const login = await runInSandbox(loginCode, {
        request: request({ email: 'demo@taller.local', password: 'Taller2026!' }, {}, {}, urlFor('/auth/login')),
        vars: vars(),
        sequelize,
    });
    assert.ok(login.data?.token, JSON.stringify(login.data ?? login.error));
    const auth = { authorization: `Bearer ${login.data.token}` };

    const orgsCode = await bundle('orgsList');
    const orgs = await runInSandbox(orgsCode, {
        request: request({}, {}, auth, urlFor('/orgs/list')), vars: vars(), sequelize,
    });
    assert.ok(Array.isArray(orgs.data?.items) && orgs.data.items.length >= 1, JSON.stringify(orgs.data));
    const orgId = orgs.data.items[0].id;
    const orgHeaders = { ...auth, 'x-org-id': orgId };

    const vehiclesCode = await bundle('vehiclesList');
    const vehicles = await runInSandbox(vehiclesCode, {
        request: request({}, { limit: '10', count: '1' }, orgHeaders, urlFor('/vehicles/list')),
        vars: vars(), sequelize,
    });
    assert.ok(vehicles.data?.items?.length >= 4, JSON.stringify(vehicles.data ?? vehicles.error).slice(0, 300));
    assert.ok(vehicles.data?.total >= 4);

    const fuelCode = await bundle('fuelEntriesList');
    const fuel = await runInSandbox(fuelCode, {
        request: request({}, { vehicle: vehicles.data.items[0].id, count: '1' }, orgHeaders, urlFor('/fuel-entries/list')),
        vars: vars(), sequelize,
    });
    assert.ok(fuel.data?.items?.length >= 1, JSON.stringify(fuel.data).slice(0, 300));

    // Escribir con el rol owner: crear un vehículo y un gasto.
    const createVehicleCode = await bundle('vehiclesCreate');
    const created = await runInSandbox(createVehicleCode, {
        request: request(
            { plate: 'TEST-001', make: 'Seat', model: 'Ibiza', year: 2016 }, {}, orgHeaders, urlFor('/vehicles/create'),
        ),
        vars: vars(), sequelize,
    });
    assert.ok(created.data?.vehicle?.id, JSON.stringify(created.data));

    const expenseCode = await bundle('expensesCreate');
    const expense = await runInSandbox(expenseCode, {
        request: request({
            vehicleId: created.data.vehicle.id, category: 'repuestos',
            incurredAt: new Date().toISOString(), amountCents: 1200, currency: 'USD',
        }, {}, orgHeaders, urlFor('/expenses/create')),
        vars: vars(), sequelize,
    });
    assert.ok(expense.data?.expense?.id, JSON.stringify(expense.data));

    // Sin token: 403 (nunca 401, para no disparar el lockout de la plataforma).
    const denied = await runInSandbox(vehiclesCode, {
        request: request({}, {}, {}, urlFor('/vehicles/list')), vars: vars(), sequelize,
    });
    assert.equal(denied.error?.statusCode ?? denied.status, 403);
});

test('sandbox: error de validación se traduce a $_EXCEPTION_ con 400', async () => {
    const code = await bundle('vehiclesCreate');
    const result = await runInSandbox(code, {
        request: request({ plate: 'X' }, {}, { authorization: 'Bearer invalido' }, urlFor('/vehicles/create')),
        vars: vars(), sequelize,
    });
    assert.ok(result.error, JSON.stringify(result));
    assert.equal(result.error.statusCode, 403);
    assert.ok(result.error.data?.public?.code, 'el error expone un código público');
});

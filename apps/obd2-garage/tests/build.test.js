import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MCP_ENDPOINT, OPERATIONS } from '../src/operations.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const buildScript = path.join(appDir, 'src', 'build.mjs');

const BUILD_ENV = {
    GARAGE_DB_URL: 'postgres://user:pass@127.0.0.1:5432/garage_test',
    GARAGE_JWT_KEY: 'test-jwt-key',
    GARAGE_JOB_TOKEN: 'test-job-token',
    GARAGE_BUILD: '9.9.9-test',
};

let output;
let outDir;

test.before(async () => {
    outDir = await mkdtemp(path.join(tmpdir(), 'garage-build-'));
    await run(process.execPath, [buildScript, '--out', outDir], {
        cwd: appDir,
        env: { ...process.env, ...BUILD_ENV },
        timeout: 120_000,
    });
    output = JSON.parse(await readFile(path.join(outDir, 'garage.app.json'), 'utf8'));
});

test.after(async () => {
    if (outDir) await rm(outDir, { recursive: true, force: true });
});

test('build: el backup declara app, variables y todos los endpoints', () => {
    assert.equal(output.app, 'obd2-garage');
    assert.match(output.idapp, /^[0-9a-f-]{36}$/);
    assert.equal(output.environment, undefined);
    assert.equal(output.endpoints.length, OPERATIONS.length + 1);

    const names = output.vrs.map((v) => v.name);
    for (const name of [
        '$_VAR_GARAGE_DB_URL',
        '$_VAR_GARAGE_JWT_KEY',
        '$_VAR_GARAGE_JOB_TOKEN',
        '$_VAR_GARAGE_JWT_TTL',
        '$_VAR_GARAGE_BUILD',
        '$_VAR_GARAGE_PERSONAL_PWA_URL',
        '$_VAR_GARAGE_ALLOW_REGISTRATION',
        '$_VAR_GARAGE_SEED_DEMO',
    ]) {
        assert.ok(names.includes(name), `falta la AppVar ${name}`);
    }
    assert.equal(output.vrs.find((v) => v.name === '$_VAR_GARAGE_BUILD').value, '9.9.9-test');
});

test('build: ids estables y sin duplicados', () => {
    const ids = output.endpoints.map((e) => e.idendpoint);
    assert.equal(new Set(ids).size, ids.length);
    for (const endpoint of output.endpoints) {
        assert.match(endpoint.idendpoint, /^[0-9a-f-]{36}$/);
        assert.equal(endpoint.idapp, output.idapp);
        assert.equal(endpoint.environment, 'prd');
        assert.equal(endpoint.access, 0, 'todo endpoint es público para la plataforma');
    }
});

test('build: operaciones JS llevan bundle y wrapper de error', () => {
    for (const operation of OPERATIONS) {
        const endpoint = output.endpoints.find((e) => e.resource === operation.resource);
        assert.ok(endpoint, `falta ${operation.resource}`);
        assert.equal(endpoint.method, operation.method);
        assert.equal(endpoint.handler, 'JS');
        assert.match(endpoint.code, /__garage_op/);
        assert.match(endpoint.code, /\$_EXCEPTION_/);
        assert.ok(endpoint.code.length > 1000, `${operation.resource} no tiene bundle`);
        assert.equal(endpoint.json_schema.in.enabled, true);
        assert.equal(endpoint.json_schema.in.schema.type, 'object');
    }
});

test('build: cada operación tiene export generado y recursos únicos', () => {
    const resources = output.endpoints.map((e) => e.resource);
    assert.equal(new Set(resources).size, resources.length);
    for (const operation of OPERATIONS) {
        assert.match(operation.key, /^[a-z][A-Za-z0-9_]*$/);
        assert.ok(operation.exportName, `${operation.key} sin exportName`);
    }
});

test('build: solo las lecturas se publican por MCP, más el gateway', () => {
    const withMcp = output.endpoints.filter((e) => e.mcp?.enabled).map((e) => e.resource).sort();
    const expected = OPERATIONS.filter((o) => o.mcp).map((o) => o.resource).sort();
    assert.deepEqual(withMcp, expected);

    const gateway = output.endpoints.find((e) => e.resource === MCP_ENDPOINT.resource);
    assert.equal(gateway.handler, 'MCP');
    assert.equal(gateway.method, 'POST');
    assert.equal(gateway.code, '');
});

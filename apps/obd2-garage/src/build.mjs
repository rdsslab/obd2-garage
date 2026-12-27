#!/usr/bin/env node
/**
 * Empaqueta las operaciones de `@obd2/garage-core` como endpoints nativos de
 * OpenFusionAPI.
 *
 * Para cada operación:
 *  1. esbuild la bundlea con `format: iife` y `globalName: __garage_op`. El
 *     bundle es autocontenido: no hay imports en runtime ni `eval`.
 *  2. `node:crypto` se resuelve a un shim que usa el módulo `crypto` que el
 *     sandbox ya inyecta (es el módulo Node completo, no solo WebCrypto).
 *  3. Se añade un wrapper que llama al handler con el contexto de la petición
 *     y traduce `HttpError`/`ValidationError` a `$_EXCEPTION_`.
 *
 * La salida es un backup de app listo para
 * `POST /api/system/app/backup/prd` (restore idempotente por nombre/id).
 *
 * Uso:
 *   node src/build.mjs [--env prd] [--config build.config.json]
 *
 * Config (todo opcional, también por variables de entorno):
 *   dbUrl, jwtKey, jobToken, jwtTtl, build, personalPwaUrl
 */
import { build as esbuild } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME, APP_VARS, MCP_ENDPOINT, OPERATIONS } from './operations.mjs';
import { wrap } from './wrapper.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');

const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : undefined;
};

const distDir = path.resolve(arg('--out') ?? path.join(appDir, 'dist'));

const environment = String(arg('--env') ?? 'prd').toLowerCase();
const configPath = arg('--config');
const fileConfig = configPath
    ? JSON.parse(await readFile(path.resolve(process.cwd(), configPath), 'utf8'))
    : {};

const pkg = JSON.parse(await readFile(path.join(appDir, 'package.json'), 'utf8'));

const config = {
    dbUrl: fileConfig.dbUrl ?? process.env.GARAGE_DB_URL ?? '',
    jwtKey: fileConfig.jwtKey ?? process.env.GARAGE_JWT_KEY ?? '',
    jobToken: fileConfig.jobToken ?? process.env.GARAGE_JOB_TOKEN ?? '',
    jwtTtl: String(fileConfig.jwtTtl ?? process.env.GARAGE_JWT_TTL ?? '43200'),
    build: String(fileConfig.build ?? process.env.GARAGE_BUILD ?? pkg.version),
    personalPwaUrl: fileConfig.personalPwaUrl ?? process.env.GARAGE_PERSONAL_PWA_URL ?? '',
    allowRegistration: String(fileConfig.allowRegistration ?? process.env.GARAGE_ALLOW_REGISTRATION ?? 'false'),
    corsOrigins: String(fileConfig.corsOrigins ?? process.env.GARAGE_CORS_ORIGINS ?? ''),
    seedDemo: String(fileConfig.seedDemo ?? process.env.GARAGE_SEED_DEMO ?? 'false'),
    appBaseUrl: String(fileConfig.appBaseUrl ?? process.env.GARAGE_APP_BASE_URL ?? ''),
    smtpHost: String(fileConfig.smtpHost ?? process.env.GARAGE_SMTP_HOST ?? ''),
    smtpPort: String(fileConfig.smtpPort ?? process.env.GARAGE_SMTP_PORT ?? ''),
    smtpSecure: String(fileConfig.smtpSecure ?? process.env.GARAGE_SMTP_SECURE ?? 'false'),
    smtpUser: String(fileConfig.smtpUser ?? process.env.GARAGE_SMTP_USER ?? ''),
    smtpPass: String(fileConfig.smtpPass ?? process.env.GARAGE_SMTP_PASS ?? ''),
    smtpFrom: String(fileConfig.smtpFrom ?? process.env.GARAGE_SMTP_FROM ?? ''),
};

/** Valor de cada AppVar declarada en el manifiesto. */
const APP_VAR_VALUES = {
    '$_VAR_GARAGE_DB_URL': config.dbUrl,
    '$_VAR_GARAGE_JWT_KEY': config.jwtKey || stableUuid('jwt-key'),
    '$_VAR_GARAGE_JOB_TOKEN': config.jobToken || stableUuid('job-token'),
    '$_VAR_GARAGE_JWT_TTL': config.jwtTtl,
    '$_VAR_GARAGE_BUILD': config.build,
    '$_VAR_GARAGE_PERSONAL_PWA_URL': config.personalPwaUrl,
    '$_VAR_GARAGE_ALLOW_REGISTRATION': config.allowRegistration,
    '$_VAR_GARAGE_CORS_ORIGINS': config.corsOrigins,
    '$_VAR_GARAGE_SEED_DEMO': config.seedDemo,
    '$_VAR_GARAGE_APP_BASE_URL': config.appBaseUrl,
    '$_VAR_GARAGE_SMTP_HOST': config.smtpHost,
    '$_VAR_GARAGE_SMTP_PORT': config.smtpPort,
    '$_VAR_GARAGE_SMTP_SECURE': config.smtpSecure,
    '$_VAR_GARAGE_SMTP_USER': config.smtpUser,
    '$_VAR_GARAGE_SMTP_PASS': config.smtpPass,
    '$_VAR_GARAGE_SMTP_FROM': config.smtpFrom,
};

/** UUID estable por nombre (v5-like) para que reinstalar actualice, no duplique. */
const stableUuid = (name) => {
    const digest = createHash('sha256').update(`obd2-garage:${name}`).digest();
    const bytes = Buffer.from(digest.subarray(0, 16));
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const IDAPP = stableUuid('app');
const OPERATIONS_MODULE = path.join(appDir, '..', '..', 'packages', 'garage-core', 'src', 'operations', 'garage.js');

/**
 * Shim de `node:crypto`. El sandbox expone `crypto` como el módulo Node, así
 * que el shim lo prefiere sobre `globalThis.crypto` (que es WebCrypto y no
 * tiene `scryptSync`). `timingSafeEqual` cae a una comparación constante si el
 * entorno solo ofrece WebCrypto.
 */
const CRYPTO_SHIM = `
const nodeCrypto = (typeof crypto !== 'undefined' && crypto) ? crypto : globalThis.crypto;
export default nodeCrypto;
export const timingSafeEqual = (a, b) => {
  if (typeof nodeCrypto?.timingSafeEqual === 'function') return nodeCrypto.timingSafeEqual(a, b);
  const left = a instanceof Uint8Array ? a : new Uint8Array(a);
  const right = b instanceof Uint8Array ? b : new Uint8Array(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
};
`;

const cryptoShimPlugin = {
    name: 'garage-crypto-shim',
    setup(build) {
        build.onResolve({ filter: /^(node:)?crypto$/ }, () => ({
            path: 'garage-crypto-shim',
            namespace: 'garage-shim',
        }));
        build.onLoad({ filter: /.*/, namespace: 'garage-shim' }, () => ({
            contents: CRYPTO_SHIM,
            loader: 'js',
            resolveDir: appDir,
        }));
    },
};

const bundleOperation = async (operation) => {
    const result = await esbuild({
        stdin: {
            contents: `export { ${operation.exportName} } from ${JSON.stringify(OPERATIONS_MODULE)};`,
            resolveDir: path.dirname(OPERATIONS_MODULE),
            sourcefile: `operation-${operation.key}.js`,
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
        legalComments: 'none',
        logLevel: 'silent',
        plugins: [cryptoShimPlugin],
        banner: { js: '' },
        footer: { js: '' },
    });
    const code = result.outputFiles?.[0]?.text ?? '';
    if (!code.includes('__garage_op')) {
        throw new Error(`El bundle de ${operation.key} no generó __garage_op`);
    }
    return wrap(code, operation.exportName);
};

const endpointBase = (operation) => ({
    idendpoint: stableUuid(`endpoint:${operation.key}`),
    idapp: IDAPP,
    environment,
    resource: operation.resource,
    method: operation.method,
    handler: operation.handler ?? 'JS',
    access: operation.access ?? 0,
    enabled: true,
    timeout: operation.timeout ?? 20,
    exclusive: false,
    title: operation.title,
    description: operation.description,
    code: operation.code ?? '',
    keywords: '',
    price_by_request: 1,
    price_kb_request: 1,
    price_kb_response: 1,
    cors: operation.cors ?? {},
    custom_data: {},
    headers_test: {},
    data_test: {},
    ctrl: {},
    mcp: {},
    json_schema: {},
});

/**
 * Umbral de tamaño por endpoint. La app de dominio se bundlea completa en cada
 * endpoint (comparte contexto, store y validaciones), así que el techo subió
 * respecto al corte anterior (120/150 KB) cuando se portó `apps/shop-server`.
 */
const WARN_CODE_BYTES = 180 * 1024;
const MAX_CODE_BYTES = 260 * 1024;

const buildEndpoint = async (operation) => {
    const endpoint = endpointBase(operation);
    if (operation.handler === 'MCP') {
        return endpoint;
    }
    endpoint.code = await bundleOperation(operation);
    const bytes = Buffer.byteLength(endpoint.code);
    if (bytes > WARN_CODE_BYTES) {
        console.warn(
            `${operation.resource}: el bundle ocupa ${(bytes / 1024).toFixed(1)} KB y supera el umbral de advertencia de 120 KB`,
        );
    }
    if (bytes > MAX_CODE_BYTES) {
        throw new Error(
            `${operation.resource}: el bundle ocupa ${(bytes / 1024).toFixed(1)} KB y supera el límite de 150 KB`,
        );
    }
    endpoint.json_schema = {
        in: { enabled: true, schema: operation.schemaIn },
        out: { enabled: false, schema: {} },
    };
    if (operation.mcp) {
        endpoint.mcp = {
            enabled: true,
            name: `garage_${operation.key}`,
            title: operation.title,
            description: operation.description,
            operation_mode: 'read',
            destructive: false,
        };
    }
    return endpoint;
};

const appVars = APP_VARS.map((variable) => ({
    name: variable.name,
    type: variable.type,
    value: APP_VAR_VALUES[variable.name] ?? '',
    note: variable.note,
}));

const main = async () => {
    await mkdir(distDir, { recursive: true });

    const endpoints = [];
    for (const operation of OPERATIONS) {
        endpoints.push(await buildEndpoint(operation));
    }
    endpoints.push(endpointBase(MCP_ENDPOINT));

    const backup = {
        app: APP_NAME,
        idapp: IDAPP,
        enabled: true,
        description: `OBD2 Garage ${config.build} (OpenFusionAPI)`,
        jwt_key: stableUuid('app-jwt-key'),
        vars: {},
        params: {},
        vrs: appVars.map((v) => ({
            idvar: stableUuid(`var:${v.name}:${environment}`),
            idapp: IDAPP,
            name: v.name,
            type: v.type,
            value: v.value,
            environment,
            note: v.note,
        })),
        endpoints,
        bots: [],
        keys: [],
        tasks: [],
        clients: [],
    };

    await writeFile(path.join(distDir, 'garage.app.json'), `${JSON.stringify(backup, null, 2)}\n`);
    await writeFile(
        path.join(distDir, 'appvars.template.json'),
        `${JSON.stringify(APP_VARS, null, 2)}\n`,
    );
    await writeFile(
        path.join(distDir, 'operations.json'),
        `${JSON.stringify(
            [...OPERATIONS, MCP_ENDPOINT].map((o) => ({
                key: o.key,
                method: o.method,
                resource: o.resource,
                handler: o.handler ?? 'JS',
                mcp: Boolean(o.mcp),
            })),
            null,
            2,
        )}\n`,
    );

    const codeBytes = endpoints.reduce((total, e) => total + Buffer.byteLength(e.code || ''), 0);
    console.log(`Garage build ${config.build} (${environment})`);
    console.log(`  endpoint(s): ${endpoints.length}`);
    console.log(`  bundle code: ${(codeBytes / 1024).toFixed(1)} KB`);
    endpoints.forEach((e) => {
        console.log(`  ${e.method.padEnd(4)} ${e.resource.padEnd(20)} ${(Buffer.byteLength(e.code || '') / 1024).toFixed(1).padStart(7)} KB`);
    });
    console.log(`  -> ${path.relative(process.cwd(), path.join(distDir, 'garage.app.json'))}`);
};

main().catch((error) => {
    console.error('[build] error:', error);
    process.exit(1);
});

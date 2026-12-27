#!/usr/bin/env node
/**
 * Genera `packages/garage-core/src/operations/garage.js` a partir de la tabla de
 * rutas de la app de dominio.
 *
 * Cada endpoint nativo de OpenFusionAPI necesita un export con nombre estable;
 * en vez de mantener 90 wrappers a mano, se derivan de `createApp().router`.
 * El archivo generado es corto y explícito: cada export llama a
 * `runGarageRoute(ctx, 'METODO /ruta')`.
 *
 * Uso:
 *   node src/gen-operations.mjs [--check]
 *
 * `--check` compara con el archivo existente y falla si difiere (lo usa el CI).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '@obd2/garage-core/app';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..', '..');
const outFile = path.join(repoRoot, 'packages', 'garage-core', 'src', 'operations', 'garage.js');
const manifestFile = path.join(appDir, 'dist', 'routes.generated.json');

/** Palabras que indican una acción o un recurso singular (sin sufijo List). */
const ACTION_WORDS = new Set([
    'me', 'current', 'status', 'audit', 'usage', 'subscription', 'timeline', 'metrics',
    'cost-report', 'chunks', 'pairing-code', 'retry-failed', 'test', 'checkout', 'webhook',
    'ack', 'cancel', 'accept', 'login', 'register', 'push', 'pull', 'purge', 'health',
    'reactivate',
]);

const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);

const camelWord = (word) => word.replace(/-(.)/g, (_, ch) => ch.toUpperCase());

/** Excepciones: nombres y recursos que la regla general no expressions bien. */
const OVERRIDES = {
    'GET /admin/audit': { key: 'auditList', resource: '/audit/list' },
    'GET /link/me': { key: 'linksMe', resource: '/links/me' },
    'POST /vehicle-links/accept': { key: 'linksAccept', resource: '/links/accept' },
    'DELETE /vehicles/:id': { key: 'vehiclesArchive', resource: '/vehicles/archive' },
    'GET /recordings/:id/chunks/:seq': { key: 'recordingsChunk', resource: '/recordings/chunk' },
    'POST /recordings/:id/chunks': { key: 'recordingsChunks', resource: '/recordings/chunks' },
    'GET /billing/plans': { key: 'billingPlansList', resource: '/billing/plans' },
    'GET /billing/invoices': { key: 'billingInvoicesList', resource: '/billing/invoices' },
    'GET /billing/subscription': { key: 'billingSubscription', resource: '/billing/subscription' },
    'GET /billing/usage': { key: 'billingUsage', resource: '/billing/usage' },
    'GET /admin/usage': { key: 'adminUsage', resource: '/admin/usage' },
    'POST /admin/retention/purge': { key: 'adminRetentionPurge', resource: '/admin/retention-purge' },
    'POST /admin/business-data/purge': { key: 'adminBusinessDataPurge', resource: '/admin/business-data-purge' },
    'GET /health': { key: 'health', resource: '/health' },
    'GET /sync/push': { key: 'syncPush', resource: '/sync/push' },
    'GET /sync/pull': { key: 'syncPull', resource: '/sync/pull' },
    'GET /sync/status': { key: 'syncStatus', resource: '/sync/status' },
};

/** Descompone una ruta en palabras (sin `:param`) y detecta la acción final. */
function analyze(routePath) {
    const segments = routePath.split('/').filter(Boolean);
    const words = segments.filter((segment) => !segment.startsWith(':'));
    const hasId = segments.some((segment) => segment.startsWith(':'));
    const last = words[words.length - 1] ?? '';
    const isAction = ACTION_WORDS.has(last);
    return { words, hasId, last, isAction, base: isAction ? words.slice(0, -1) : words };
}

const stem = (words) => words
    .map((word, index) => (index === 0 ? camelWord(word) : capitalize(camelWord(word))))
    .join('');

/** `GET /fuel-entries` -> `fuelEntriesList`; `PATCH /fuel-entries/:id` -> `fuelEntriesUpdate`. */
export function exportNameFor(method, routePath) {
    const override = OVERRIDES[`${method} ${routePath}`];
    if (override) return override.key;
    const { hasId, last, isAction, base } = analyze(routePath);
    const name = stem(base);
    if (isAction && (method === 'GET' || method === 'POST')) return `${name}${capitalize(camelWord(last))}`;
    if (hasId && method === 'GET') return `${name}Get`;
    if (method === 'GET') return `${name}List`;
    if (method === 'POST') return `${name}Create`;
    if (method === 'PATCH') return `${name}Update`;
    if (method === 'DELETE') return `${name}Delete`;
    return `${name}Run`;
}

/** Ruta interna -> recurso público `/api/obd2-garage/<resource>`. */
export function resourceFor(method, routePath) {
    const override = OVERRIDES[`${method} ${routePath}`];
    if (override) return override.resource;
    const { hasId, last, isAction, base } = analyze(routePath);
    const prefix = `/${base.join('/')}`;
    if (isAction && (method === 'GET' || method === 'POST')) return `${prefix}/${last}`;
    if (hasId && method === 'GET') return `${prefix}/get`;
    if (method === 'GET') return `${prefix}/list`;
    if (method === 'POST') return `${prefix}/create`;
    if (method === 'PATCH') return `${prefix}/update`;
    if (method === 'DELETE') return `${prefix}/delete`;
    return prefix;
}

const routeTable = () => {
    const app = createApp({
        db: {},
        config: {
            corsOrigins: [], maxBodyBytes: 1, loginAttemptsPerMinute: 1,
            pairingAttemptsPerMinute: 1, allowRegistration: true, purgeBatchSize: 1,
        },
        jwtKey: 'x'.repeat(32),
        log: () => {},
        store: {},
    });
    return app.router.routes
        .filter((route) => !route.absolute)
        .map((route) => ({
            method: route.method,
            path: route.path,
            scope: route.scope,
            capability: route.capability ?? null,
            key: exportNameFor(route.method, route.path),
            resource: resourceFor(route.method, route.path),
        }));
};

const HEADER = `/**
 * OPERACIONES DE GARAGE — ARCHIVO GENERADO (node src/gen-operations.mjs).
 *
 * Cada endpoint nativo de OpenFusionAPI se empaqueta como un export con nombre
 * estable. El cuerpo es un wrapper fino sobre \`runGarageRoute\`: la lógica de
 * negocio vive en \`packages/garage-core/src/app/\` (dominio compartido, probado
 * con las suites de \`test/app/\`).
 *
 * No editar a mano: regenerar con \`node apps/obd2-garage/src/gen-operations.mjs\`.
 */
import { runGarageRoute } from '../runtime/route.js';

export { dbInit, seedDemo } from './maintenance.js';

`;

const main = async () => {
    const routes = routeTable();
    const keys = routes.map((r) => r.key);
    const duplicates = keys.filter((key, index) => keys.indexOf(key) !== index);
    if (duplicates.length) {
        throw new Error(`Claves duplicadas: ${[...new Set(duplicates)].join(', ')}`);
    }

    const body = routes.map((route) => (
        `/** ${route.method} ${route.path}${route.capability ? ` · ${route.capability}` : ''} */\n`
        + `export const ${route.key} = (context) => runGarageRoute(context, ${JSON.stringify(`${route.method} ${route.path}`)});\n`
    )).join('\n');

    const content = `${HEADER}${body}`;
    const existing = await readFile(outFile, 'utf8').catch(() => null);
    if (process.argv.includes('--check')) {
        if (existing !== content) {
            console.error('[gen-operations] el archivo generado está desactualizado');
            process.exit(1);
        }
        console.log('[gen-operations] generador al día');
        return;
    }
    await writeFile(outFile, content);
    await mkdir(path.dirname(manifestFile), { recursive: true });
    await writeFile(manifestFile, `${JSON.stringify(routes, null, 2)}\n`);
    console.log(`[gen-operations] ${routes.length} operaciones -> ${path.relative(repoRoot, outFile)}`);
};

main().catch((error) => {
    console.error('[gen-operations] error:', error);
    process.exit(1);
});

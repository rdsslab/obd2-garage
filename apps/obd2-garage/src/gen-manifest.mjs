#!/usr/bin/env node
/**
 * Genera `apps/obd2-garage/src/operations.mjs` (el manifiesto de endpoints de
 * OpenFusionAPI) a partir de `dist/routes.generated.json`, que produce
 * `gen-operations.mjs` desde la tabla de rutas del dominio.
 *
 * El manifiesto es el contrato público: recurso, método, título, descripción,
 * JSON Schema de entrada y si se publica como tool MCP.
 *
 * Uso:
 *   node src/gen-manifest.mjs [--check]
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const routesFile = path.join(appDir, 'dist', 'routes.generated.json');
const outFile = path.join(appDir, 'src', 'operations.mjs');

/** Título legible por recurso (sin el sufijo de acción). */
const TITLES = {
    '/health': 'Garage health',
    '/auth/login': 'Garage login',
    '/auth/register': 'Garage register',
    '/auth/me': 'Yo',
    '/db/init': 'Garage database init',
    '/seed/demo': 'Garage seed demo',
    '/orgs': 'organizaciones',
    '/locations': 'ubicaciones',
    '/members': 'miembros',
    '/customers': 'clientes',
    '/vehicles': 'vehículos',
    '/audit': 'auditoría',
    '/admin': 'administración',
    '/catalogs/fuel-types': 'catálogo de combustibles',
    '/catalogs/maintenance-types': 'catálogo de mantenimientos',
    '/fuel-entries': 'combustible',
    '/expenses': 'gastos',
    '/maintenance-plans': 'planes de mantenimiento',
    '/maintenance-records': 'registros de mantenimiento',
    '/sync': 'sincronización',
    '/links': 'vínculos',
    '/vehicle-links': 'vínculos de vehículo',
    '/dtc-events': 'códigos DTC',
    '/anomalies': 'anomalías',
    '/recordings': 'grabaciones',
    '/attachments': 'adjuntos',
    '/reminders': 'recordatorios',
    '/notifications': 'notificaciones',
    '/billing': 'facturación',
};

const ACTION_TITLES = {
    list: 'Listar',
    get: 'Obtener',
    create: 'Crear',
    update: 'Actualizar',
    delete: 'Eliminar',
    archive: 'Archivar',
};

const titleFor = (resource, method) => {
    const parts = resource.split('/').filter(Boolean);
    const action = parts.pop() ?? '';
    const base = parts.join('/');
    const noun = TITLES[resource] ?? TITLES[`/${parts.join('/')}`] ?? base;
    if (ACTION_TITLES[action]) return `${ACTION_TITLES[action]} ${noun}`;
    if (resource === '/health') return TITLES['/health'];
    if (resource === '/auth/me') return TITLES['/auth/me'];
    return `${method} ${resource}`;
};

/** Parámetros de consulta habituales en las listas. */
const LIST_QUERY = {
    q: { type: 'string', description: 'Texto libre de búsqueda.' },
    limit: { type: 'integer', description: 'Máximo de resultados (1-200).' },
    offset: { type: 'integer', description: 'Desplazamiento.' },
    count: { type: 'string', description: '1 para incluir el total.' },
    vehicle: { type: 'string', description: 'UUID del vehículo.' },
    location: { type: 'string', description: 'UUID de la ubicación.' },
    from: { type: 'string', description: 'Fecha ISO inicial.' },
    to: { type: 'string', description: 'Fecha ISO final.' },
    status: { type: 'string', description: 'Estado del registro.' },
    all: { type: 'string', description: '1 para incluir inactivos (catálogos).' },
    since: { type: 'integer', description: 'Cursor seq del último cambio aplicado.' },
    entity: { type: 'string', description: 'Tipo de entidad (vehicle, customer...).' },
    entityId: { type: 'string', description: 'UUID de la entidad.' },
};

const ID_PARAM = { type: 'string', description: 'UUID del registro.' };

const schemaFor = (route) => {
    const { method, resource, path: routePath } = route;
    const properties = {};
    const required = [];
    if (method === 'GET') {
        const isList = resource.endsWith('/list') || routePath.includes(':');
        if (isList) Object.assign(properties, LIST_QUERY);
        else if (routePath.includes(':')) properties.id = ID_PARAM;
        else if (resource === '/recordings/chunk') {
            properties.id = ID_PARAM;
            properties.seq = { type: 'integer', description: 'Número de secuencia del chunk.' };
        }
        return { type: 'object', properties, additionalProperties: false };
    }
    if (routePath.includes(':') || /\/(update|delete|archive|ack|cancel|chunk|chunks)$/.test(resource)) {
        properties.id = ID_PARAM;
        required.push('id');
    }
    if (resource === '/recordings/chunks') {
        properties.id = ID_PARAM;
        properties.seq = { type: 'integer', description: 'Número de secuencia del chunk.' };
        properties.data = { type: 'string', description: 'Contenido del chunk en base64.' };
        required.push('id', 'seq', 'data');
    }
    if (resource === '/recordings/create') {
        properties.vehicleId = { type: 'string', description: 'UUID del vehículo.' };
        properties.startedAt = { type: 'string', description: 'Inicio de la grabación (ISO).' };
        properties.notes = { type: 'string', description: 'Notas.' };
        required.push('vehicleId');
    }
    if (resource === '/attachments/create') {
        properties.vehicleId = { type: 'string', description: 'UUID del vehículo.' };
        properties.entity = { type: 'string', description: 'Entidad a la que se adjunta.' };
        properties.entityId = { type: 'string', description: 'UUID de la entidad.' };
        properties.kind = { type: 'string', description: 'photo | invoice | document | other.' };
        properties.mime = { type: 'string', description: 'MIME type del archivo.' };
        properties.data = { type: 'string', description: 'Contenido en base64.' };
        required.push('vehicleId', 'mime', 'data');
    }
    if (resource === '/sync/push') {
        properties.device_id = { type: 'string', description: 'ID de dispositivo (cadena).' };
        properties.changes = {
            type: 'array',
            description: 'Lista de operaciones de sync (crea/update/archiva).',
            items: { type: 'object' },
        };
        required.push('device_id', 'changes');
    }
    if (resource === '/links/accept') {
        properties.code = { type: 'string', description: 'Código de emparejamiento de 8 caracteres.' };
        properties.deviceId = { type: 'string', description: 'Identificador del dispositivo.' };
        properties.permissions = { type: 'array', description: 'Permisos concedidos.', items: { type: 'string' } };
        properties.consentVersion = { type: 'string', description: 'Versión del consentimiento aceptado.' };
        required.push('code', 'deviceId');
    }
    if (Object.keys(properties).length === 0) {
        // Cuerpo libre: el handler valida con los esquemas de @obd2/shop-core.
        return { type: 'object', additionalProperties: true };
    }
    return { type: 'object', properties, required, additionalProperties: true };
};

const descriptionFor = (route) => {
    const { method, resource, capability } = route;
    const prefix = method === 'GET' ? 'READ ONLY: ' : '';
    const title = titleFor(resource, method).toLowerCase();
    const cap = capability ? ` Requiere capacidad ${capability}.` : '';
    if (resource === '/health') {
        return 'READ ONLY: estado del servicio, versión desplegada, esquema aplicado y conectividad con la base de datos del taller.';
    }
    if (resource === '/db/init') {
        return 'Aplica migraciones y, opcionalmente, el seed de datos demo. Requiere X-Garage-Job-Token cuando la AppVar está definida.';
    }
    if (resource === '/seed/demo') {
        return 'Crea (una sola vez) la organización demo con vehículos, libro, diagnóstico y notificaciones. Requiere X-Garage-Job-Token.';
    }
    if (resource === '/mcp/server') {
        return 'MCP gateway para las herramientas del taller.';
    }
    return `${prefix}${title}.${cap}`;
};

const isReadOnly = (route) => route.method === 'GET'
    && !['/billing/checkout', '/billing/webhook'].includes(route.resource);

const main = async () => {
    const routes = JSON.parse(await readFile(routesFile, 'utf8'));
    const operations = [];

    for (const route of routes) {
        operations.push({
            key: route.key,
            exportName: route.key,
            method: route.method === 'GET' ? 'GET' : 'POST',
            resource: route.resource,
            title: titleFor(route.resource, route.method),
            description: descriptionFor(route),
            schemaIn: schemaFor(route),
            mcp: isReadOnly(route),
        });
    }

    // Operaciones de mantenimiento (no salen de la tabla de rutas).
    operations.unshift(
        {
            key: 'db_init',
            exportName: 'dbInit',
            method: 'POST',
            resource: '/db/init',
            title: 'Garage database init',
            description: descriptionFor({ method: 'POST', resource: '/db/init', capability: null }),
            schemaIn: { type: 'object', properties: { seed: { type: 'boolean', description: 'Crear datos demo.' } }, additionalProperties: false },
            mcp: false,
        },
        {
            key: 'seed_demo',
            exportName: 'seedDemo',
            method: 'POST',
            resource: '/seed/demo',
            title: 'Garage seed demo',
            description: descriptionFor({ method: 'POST', resource: '/seed/demo', capability: null }),
            schemaIn: { type: 'object', additionalProperties: false },
            mcp: false,
        },
    );

    const seen = new Set();
    for (const operation of operations) {
        if (seen.has(operation.resource)) {
            throw new Error(`Recurso duplicado: ${operation.resource}`);
        }
        seen.add(operation.resource);
    }

    const serialize = (value) => JSON.stringify(value, null, 4)
        .split('\n')
        .map((line, index) => (index === 0 ? line : `        ${line}`))
        .join('\n');

    const body = operations.map((operation) => {
        const lines = [
            '    {',
            `        key: ${JSON.stringify(operation.key)},`,
            `        exportName: ${JSON.stringify(operation.exportName)},`,
            `        method: ${JSON.stringify(operation.method)},`,
            `        resource: ${JSON.stringify(operation.resource)},`,
            `        title: ${JSON.stringify(operation.title)},`,
            `        description: ${JSON.stringify(operation.description)},`,
            `        schemaIn: ${serialize(operation.schemaIn)},`,
            `        mcp: ${operation.mcp},`,
            '    },',
        ];
        return lines.join('\n');
    }).join('\n');

    const content = `/**
 * MANIFIESTO DE ENDPOINTS DE GARAGE — ARCHIVO GENERADO (node src/gen-manifest.mjs).
 *
 * Cada entrada describe UN endpoint nativo del recurso estático
 * \`/api/obd2-garage/<resource>/<env>\`. El código lo bundlea \`src/build.mjs\`
 * desde los exports de \`@obd2/garage-core/operations/garage\`.
 *
 * Todo endpoint es \`access: 0\` (público para la plataforma) porque la
 * autenticación la impone Garage dentro del handler con su propio JWT. Si la
 * plataforma exigiera su bearer, la PWA personal (que manda el token de Garage
 * en \`Authorization\`) no podría llamar. Los fallos de auth son 403, nunca 401.
 *
 * \`mcp.enabled\` convierte la operación en tool MCP (solo lecturas en v1).
 *
 * No editar a mano: regenerar con
 * \`node apps/obd2-garage/src/gen-manifest.mjs\`.
 */

export const APP_NAME = 'obd2-garage';

/** Cabeceras que la PWA (mismo origen) y la PWA personal (cross-origin) envían. */
const CORS = {
    origin: true,
    credentials: true,
    allowedHeaders: [
        'content-type',
        'authorization',
        'x-garage-token',
        'x-org-id',
        'x-garage-job-token',
    ],
    methods: ['GET', 'POST', 'OPTIONS'],
};

/**
 * @typedef {Object} Operation
 * @property {string} key          Identificador interno estable.
 * @property {string} exportName   Export de \`operations/garage.js\`.
 * @property {string} method       GET | POST.
 * @property {string} resource     Recurso dentro de la app (empieza por \`/\`).
 * @property {string} title
 * @property {string} description
 * @property {object} schemaIn     JSON Schema de entrada (MCP/docs).
 * @property {boolean} [mcp]       Publicar como tool MCP (solo lecturas en v1).
 */

/** @type {Operation[]} */
export const OPERATIONS = [
${body}
];

/** Endpoint MCP que publica las operaciones marcadas con \`mcp: true\`. */
export const MCP_ENDPOINT = {
    key: 'mcp_server',
    method: 'POST',
    resource: '/mcp/server',
    handler: 'MCP',
    title: 'Garage MCP server',
    description: 'MCP gateway para las herramientas del taller.',
    code: '',
    access: 0,
    timeout: 30,
};

/** AppVar declaradas por la app (valores se inyectan en el build o en el install). */
export const APP_VARS = [
    {
        name: '\$_VAR_GARAGE_DB_URL',
        type: 'string',
        note: 'Cadena de conexión Postgres de la base EXCLUSIVA del taller (no la de OpenFusionAPI).',
    },
    {
        name: '\$_VAR_GARAGE_JWT_KEY',
        type: 'string',
        note: 'Clave HS256 con la que Garage firma sus propios tokens de sesión.',
    },
    {
        name: '\$_VAR_GARAGE_JOB_TOKEN',
        type: 'string',
        note: 'Token que protege db/init, el seed demo y las tareas programadas.',
    },
    {
        name: '\$_VAR_GARAGE_JWT_TTL',
        type: 'string',
        note: 'Duración del token de sesión en segundos (por defecto 43200).',
    },
    {
        name: '\$_VAR_GARAGE_BUILD',
        type: 'string',
        note: 'Versión visible del backend/PWA de taller.',
    },
    {
        name: '\$_VAR_GARAGE_PERSONAL_PWA_URL',
        type: 'string',
        note: 'URL de la PWA personal (GitHub Pages) que se muestra en enlaces de emparejamiento.',
    },
    {
        name: '\$_VAR_GARAGE_ALLOW_REGISTRATION',
        type: 'string',
        note: 'true|false: permite el registro público de talleres (por defecto false).',
    },
    {
        name: '\$_VAR_GARAGE_CORS_ORIGINS',
        type: 'string',
        note: 'Orígenes CORS adicionales separados por comas (la plataforma ya declara los suyos).',
    },
    {
        name: '\$_VAR_GARAGE_SEED_DEMO',
        type: 'string',
        note: 'true: db/init crea además los datos demo para e2e.',
    },
    {
        name: '\$_VAR_GARAGE_APP_BASE_URL',
        type: 'string',
        note: 'URL pública de la app (enlaces en correos y checkout).',
    },
    {
        name: '\$_VAR_GARAGE_SMTP_HOST',
        type: 'string',
        note: 'SMTP global opcional para notificaciones (con GARAGE_SMTP_PORT).',
    },
    {
        name: '\$_VAR_GARAGE_SMTP_PORT',
        type: 'string',
        note: 'Puerto SMTP global.',
    },
    {
        name: '\$_VAR_GARAGE_SMTP_SECURE',
        type: 'string',
        note: 'true|false: TLS implícito (465).',
    },
    {
        name: '\$_VAR_GARAGE_SMTP_USER',
        type: 'string',
        note: 'Usuario SMTP global.',
    },
    {
        name: '\$_VAR_GARAGE_SMTP_PASS',
        type: 'string',
        note: 'Contraseña SMTP global.',
    },
    {
        name: '\$_VAR_GARAGE_SMTP_FROM',
        type: 'string',
        note: 'Remitente SMTP global.',
    },
];
`;

    const existing = await readFile(outFile, 'utf8').catch(() => null);
    if (process.argv.includes('--check')) {
        if (existing !== content) {
            console.error('[gen-manifest] el manifiesto está desactualizado');
            process.exit(1);
        }
        console.log('[gen-manifest] manifiesto al día');
        return;
    }
    await writeFile(outFile, content);
    console.log(`[gen-manifest] ${operations.length} operaciones -> ${path.relative(process.cwd(), outFile)}`);
};

main().catch((error) => {
    console.error('[gen-manifest] error:', error);
    process.exit(1);
});

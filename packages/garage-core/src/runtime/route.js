/**
 * Puente entre un endpoint nativo de OpenFusionAPI y la app de dominio de Garage.
 *
 * Cada endpoint recibe el contexto del sandbox (`request`, `sequelize`, `vars`,
 * `env`) y una clave de ruta (`GET /fuel-entries`). Aquí se construye una
 * petición HTTP falsa compatible con `createApp().handle()` y se devuelve
 * `{ status, headers, body }` para que el wrapper del endpoint decida si
 * asigna `$_RETURN_DATA_` o lanza `$_EXCEPTION_`.
 *
 * No hay dispatcher RPC en la plataforma: cada endpoint lleva su propio bundle
 * con la ruta incrustada; este módulo solo adapta formatos.
 *
 * Ni `Buffer` ni `URL` existen en el sandbox: las conversiones usan
 * `../bytes.js` y el parseo de la URL es propio (`parseUrl` en `app/app.js`).
 */
import { createApp } from '../app/index.js';
import { migrate } from '../db/index.js';
import { concat as concatBytes, utf8Decode } from '../bytes.js';
import { garageConfig } from './config.js';
import { withDatabase } from './database.js';

/** Bases ya migradas en este proceso (la migración es idempotente y barata). */
const migrated = new Set();

/**
 * Petición HTTP falsa a partir del objeto `request` del sandbox.
 *
 * `for await (const chunk of req)` de `parseBody` necesita un iterable
 * asíncrono: se sintetiza a partir de `request.body` ya parseado por la
 * plataforma.
 */
function requestShim(request, method) {
    const body = request?.body;
    const hasBody = body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD';
    return {
        method,
        url: String(request?.url ?? '/'),
        headers: request?.headers ?? {},
        socket: { remoteAddress: request?.ip ?? null },
        async *[Symbol.asyncIterator]() {
            if (!hasBody) return;
            yield JSON.stringify(body);
        },
    };
}

/** Respuesta HTTP falsa que captura status, cabeceras y cuerpo. */
function responseShim() {
    const chunks = [];
    return {
        statusCode: 200,
        headers: {},
        writeHead(status, headers = {}) {
            this.statusCode = status;
            this.headers = { ...this.headers, ...headers };
            return this;
        },
        end(body) {
            if (body !== undefined && body !== null && body !== '') chunks.push(body);
            return this;
        },
        body: () => (chunks.length === 1 ? chunks[0] : concatBytes(chunks)),
    };
}

const parseJson = (text) => {
    if (!text || !text.length) return null;
    try {
        return JSON.parse(typeof text === 'string' ? text : utf8Decode(text));
    } catch {
        return null;
    }
};

/**
 * Serializa `request.query` (objeto de Fastify) a query string. No usa
 * `URLSearchParams`: tampoco existe en el sandbox de OpenFusionAPI.
 */
function queryString(query) {
    if (!query || typeof query !== 'object') return '';
    const parts = [];
    for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        const values = Array.isArray(value) ? value : [value];
        for (const item of values) {
            parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
        }
    }
    return parts.length ? `?${parts.join('&')}` : '';
}

/**
 * Ejecuta una ruta de Garage y devuelve `{ status, headers, body }`.
 * `body` es el JSON parseado, o el binario cuando la ruta lo devuelve.
 * Los status >= 400 se lanzan como error para que el wrapper use `$_EXCEPTION_`.
 */
function fillPathParams(routePath, request) {
    if (!routePath.includes(':')) return routePath;
    const source = {
        ...(request?.query && typeof request.query === 'object' ? request.query : {}),
        ...(request?.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {}),
    };
    return routePath.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (match, name) => {
        const value = source[name];
        if (value === undefined || value === null || value === '') return match;
        return encodeURIComponent(String(value));
    });
}

export async function runGarageRoute({ request, sequelize, vars, env }, routeKey) {
    const config = garageConfig(vars);
    if (!config.jwtKey) {
        throw Object.assign(new Error('Falta la AppVar GARAGE_JWT_KEY'), { status: 500 });
    }
    const [method, routePath] = String(routeKey).split(' ');
    // La URL pública del endpoint (`/api/obd2-garage/<resource>/prd`) no
    // coincide con la ruta interna del dominio; solo se conservan los query.
    const publicUrl = String(request?.url ?? '');
    const queryIndex = publicUrl.indexOf('?');
    const search = queryIndex === -1 ? queryString(request?.query) : publicUrl.slice(queryIndex);
    const resolvedPath = fillPathParams(routePath, request);
    const url = `/api/obd2-garage${resolvedPath}${search}`;

    return withDatabase(sequelize, config, async (db) => {
        if (!migrated.has(config.dbUrl)) {
            await migrate(db);
            migrated.add(config.dbUrl);
        }
        const app = createApp({ db, config, jwtKey: config.jwtKey, log: () => {} });
        // Ojo: no hacer spread del request de Fastify — `headers`, `query` y
        // `body` son getters del prototipo y se perderían.
        const req = requestShim({
            headers: request?.headers,
            body: request?.body,
            query: request?.query,
            ip: request?.ip,
            url,
        }, method);
        const res = responseShim();
        await app.handle(req, res);

        const raw = res.body();
        const contentType = String(res.headers['Content-Type'] ?? '');
        const isJson = contentType.includes('application/json');
        const body = isJson ? parseJson(raw) : raw;

        if (res.statusCode >= 400) {
            // El wrapper del endpoint traduce el error a `$_EXCEPTION_`.
            // 401 -> 403: el rate limiter de OpenFusionAPI cuenta los 401 con
            // credenciales y puede bloquear la IP incluso en endpoints públicos.
            const status = res.statusCode === 401 ? 403 : res.statusCode;
            const error = new Error(body?.error || `Error HTTP ${status}`);
            error.status = status;
            error.code = body?.code;
            if (body?.fields) error.fields = body.fields;
            throw error;
        }

        if (!isJson) {
            return { binary: true, status: res.statusCode, headers: res.headers, body: raw };
        }
        return {
            status: res.statusCode,
            headers: res.headers,
            body: body === null ? undefined : body,
            env: env ?? null,
        };
    });
}

/**
 * Aplicación HTTP del taller: enrutado, contexto de autenticación y rutas.
 *
 * Base: `/api/obd2-garage/...`. Se acepta un sufijo de entorno opcional
 * (`/vehicles/prd`) para desplegar detrás de OpenFusionAPI sin cambios en los
 * clientes. Las respuestas de error siempre son `{ error, code, trace_id }`.
 *
 * El contexto (`ctx`) resuelve SIEMPRE: usuario del token, membresía activa
 * y `orgId`. La organización nunca se acepta desde el cuerpo.
 */
import crypto from 'node:crypto';
import {
    can, resolveActiveMembership, canAccessVehicle, slugify,
    validate, withDefaults, ValidationError, uuidv7,
    ORG_CREATE, ORG_UPDATE, LOCATION_CREATE, LOCATION_UPDATE,
    CUSTOMER_CREATE, CUSTOMER_UPDATE, VEHICLE_CREATE, VEHICLE_UPDATE,
    MEMBER_CREATE, MEMBER_UPDATE, LOGIN, REGISTER,
} from '@obd2/shop-core';
import {
    HttpError, unauthorized, forbidden, notFound, conflict,
    badRequest, payloadTooLarge, tooManyRequests,
} from '../errors.js';
import { bearerToken, verifyJwt, signJwt, hashPassword, verifyPassword } from '../auth.js';
import { transaction, schemaVersion } from './db.js';
import { concat as concatBytes, utf8Decode } from '../bytes.js';
import { createStore } from './data.js';
import { registerBookRoutes } from './routes-book.js';
import { registerSyncRoutes } from './routes-sync.js';
import { registerLinkRoutes } from './routes-links.js';
import { registerDiagnosticsRoutes } from './routes-diagnostics.js';
import { registerAttachmentRoutes } from './routes-attachments.js';
import { registerReminderRoutes } from './routes-reminders.js';
import { registerNotificationRoutes } from './routes-notifications.js';
import { registerBillingRoutes } from './routes-billing.js';

/** Versión visible (la inyecta el build o la AppVar GARAGE_BUILD). */
const PACKAGE_VERSION_FALLBACK = '0.0.0';

const ENV_SUFFIXES = new Set(['dev', 'qa', 'prd']);
const BASE_PATH = '/api/obd2-garage';

/** Entidades de negocio que se replican por /sync/pull (docs §7.4). */
const SYNC_LOG_ENTITIES = new Set(['vehicle', 'customer', 'maintenance_plan', 'fuel_entry', 'expense', 'maintenance_record']);

// Hash de relleno: comparación constante aunque el correo no exista.
const DUMMY_HASH = 'scrypt$00000000000000000000000000000000$' + '0'.repeat(128);

// ------------------------------------------------------------------ utilidades

const traceId = () => crypto.randomUUID();
const clone = (value) => (value === null || value === undefined ? null : JSON.parse(JSON.stringify(value)));

const publicUser = (user) => user && {
    id: user.id,
    email: user.email,
    name: user.name ?? null,
    createdAt: user.createdAt,
};

const pageParams = (query) => ({
    limit: Math.min(Math.max(1, Number(query.get('limit')) || 50), 200),
    offset: Math.max(0, Number(query.get('offset')) || 0),
});

const slugFor = (name) => slugify(name) || `taller-${uuidv7().slice(0, 8)}`;

function compile(path) {
    const names = [];
    const pattern = path.split('/').map(segment => {
        if (segment.startsWith(':')) {
            names.push(segment.slice(1));
            return '([^/]+)';
        }
        return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('/');
    return { regex: new RegExp(`^${pattern}$`), names };
}

/**
 * Descompone una URL sin usar el global `URL` (no existe en el sandbox de
 * OpenFusionAPI). Devuelve la ruta y un objeto compatible con
 * `URLSearchParams` (solo `get`, que es lo que consume el dominio).
 */
export function parseUrl(rawUrl) {
    const text = String(rawUrl ?? '/');
    const mark = text.indexOf('?');
    const pathname = mark === -1 ? text : text.slice(0, mark);
    const search = mark === -1 ? '' : text.slice(mark + 1);
    const params = new Map();
    for (const pair of search.split('&')) {
        if (!pair) continue;
        const eq = pair.indexOf('=');
        const key = decodeURIComponent((eq === -1 ? pair : pair.slice(0, eq)).replace(/\+/g, ' '));
        const value = eq === -1 ? '' : decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, ' '));
        if (!params.has(key)) params.set(key, value);
    }
    return { pathname, query: { get: (key) => params.get(String(key)) ?? null } };
}

function createRouter() {
    const routes = [];
    const add = (method, path, options, handler) => {
        const absolute = options.absolute === true;
        const pattern = absolute ? path : `${BASE_PATH}${path}`;
        const { regex, names } = compile(pattern);
        routes.push({ method, path, regex, names, ...options, handler });
    };
    return { routes, add };
}

export function createApp({ db, config, jwtKey, log = () => {}, store = createStore(db) }) {
    const router = createRouter();
    const loginBuckets = new Map();
    const pairingBuckets = new Map();

    const makeBucket = (map, ip, limit) => {
        const now = Date.now();
        const bucket = map.get(ip);
        if (!bucket || bucket.resetAt <= now) {
            map.set(ip, { count: 1, resetAt: now + 60_000 });
            return true;
        }
        bucket.count += 1;
        return bucket.count <= Math.max(1, limit);
    };

    const consumeLoginAttempt = (ip) => makeBucket(loginBuckets, ip, config.loginAttemptsPerMinute ?? 20);
    /** Intentos de aceptar un código de emparejamiento (docs §914). */
    const consumePairingAttempt = (ip) => makeBucket(pairingBuckets, ip, config.pairingAttemptsPerMinute ?? 30);

    // ------------------------------------------------------------- contexto

    const corsHeaders = (origin) => {
        if (!config.corsOrigins.length || !origin) return {};
        const allowed = config.corsOrigins.includes('*') || config.corsOrigins.includes(origin);
        return allowed ? {
            'Access-Control-Allow-Origin': origin,
            'Vary': 'Origin',
            'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Org-Id',
            'Access-Control-Expose-Headers': 'Content-Type,Content-Length,Content-Disposition',
            'Access-Control-Max-Age': '600',
        } : {};
    };

    const parseBody = async (req) => {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
            size += chunk.length;
            if (size > config.maxBodyBytes) throw payloadTooLarge();
            chunks.push(chunk);
        }
        if (!chunks.length) return {};
        const raw = utf8Decode(concatBytes(chunks));
        if (!raw.trim()) return {};
        try {
            const parsed = JSON.parse(raw);
            if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('no objeto');
            }
            return parsed;
        } catch {
            throw badRequest('El cuerpo debe ser JSON de objeto');
        }
    };

    /** Usuario + membresía activa resuelta SOLO del token y X-Org-Id. */
    const authenticate = async (req) => {
        const token = bearerToken(req.headers);
        if (!token) throw unauthorized('Falta el token Bearer');
        const payload = verifyJwt(token, jwtKey);
        if (!payload) throw unauthorized('Token inválido o expirado');
        const user = await store.getUser(payload.sub);
        if (!user) throw unauthorized('El usuario ya no existe');

        const memberships = (await store.listOrgsForUser(user.id)).map(row => ({
            id: row.membership.id,
            orgId: row.id,
            orgName: row.name,
            role: row.membership.role,
            status: row.membership.status,
            homeLocationId: row.membership.homeLocationId,
        }));

        const requestedOrgId = String(req.headers['x-org-id'] ?? '').trim() || null;
        const resolved = resolveActiveMembership(memberships, requestedOrgId);
        if (resolved.error === 'forbidden') throw forbidden('No perteneces a esa organización');

        return {
            user: publicUser(user),
            userId: user.id,
            // Con varias membresías y sin X-Org-Id, `orgId` queda vacío y las
            // rutas de organización devuelven `org_required` al usarse.
            orgId: resolved.membership?.orgId ?? null,
            role: resolved.membership?.role ?? null,
            membership: resolved.membership ?? null,
            memberships,
        };
    };

    /**
     * Token de vínculo (PWA personal): identidad limitada a UN vehículo
     * activo. No pasa por usuarios ni membresías (docs §7.6).
     */
    const authenticateLink = async (payload) => {
        const link = await store.getVehicleLinkById(payload.sub);
        if (!link || link.orgId !== payload.org || link.vehicleId !== payload.veh) {
            throw unauthorized('El vínculo ya no existe');
        }
        if (link.status !== 'active') throw unauthorized('El vínculo ya no está activo');
        return {
            authType: 'link',
            linkId: link.id,
            orgId: link.orgId,
            vehicleId: link.vehicleId,
            role: 'customer',
            userId: null,
            user: null,
            memberships: [],
        };
    };

    /**
     * Auditoría de una mutación (mismo actor, misma organización).
     * Además alimenta `change_log` para /sync/pull: así los cambios hechos por
     * REST y por sincronización comparten el mismo historial de replicación.
     */
    const audit = async (ctx, action, entity, entityId, { before = null, after = null, changeLog = true } = {}) => {
        await ctx.store.writeAudit({
            id: uuidv7(),
            orgId: ctx.orgId,
            actorUserId: ctx.userId,
            actorRole: ctx.role,
            action,
            entity,
            entityId,
            before: clone(before),
            after: clone(after),
            ip: ctx.ip,
            userAgent: ctx.userAgent,
        });

        if (!changeLog || !ctx.orgId || !SYNC_LOG_ENTITIES.has(entity)) return;
        const op = /\.(delete|archive|revoke|deactivate)$/.test(action) ? 'delete' : 'upsert';
        const row = op === 'delete' ? (before ?? { id: entityId }) : (after ?? { id: entityId });
        if (!row) return;
        await ctx.store.logChange({
            orgId: ctx.orgId,
            entity,
            entityId,
            op,
            vehicleId: entity === 'vehicle' ? entityId : row.vehicleId ?? null,
            actorUserId: ctx.userId,
            actorRole: ctx.role,
            deviceId: null,
            payload: row,
        });
    };

    const issueToken = (user) => ({
        token: signJwt({ sub: user.id }, jwtKey, { ttlSeconds: config.jwtTtlSeconds }),
        tokenType: 'Bearer',
        expiresIn: config.jwtTtlSeconds,
        user: publicUser(user),
    });

    /** Referencias cruzadas deben existir dentro de la organización. */
    const assertReferences = async (ctx, input) => {
        if (input.homeLocationId && !(await ctx.store.getLocation(ctx.orgId, input.homeLocationId))) {
            throw badRequest('La ubicación no pertenece a la organización', { homeLocationId: 'desconocida' });
        }
        if (input.customerId && !(await ctx.store.getCustomer(ctx.orgId, input.customerId))) {
            throw badRequest('El cliente no pertenece a la organización', { customerId: 'desconocido' });
        }
        if (input.fuelTypeId) {
            // Los catálogos llegan en la siguiente entrega; mientras tanto no se
            // aceptan identificadores de combustible.
            throw badRequest('Catálogo de combustible no disponible todavía', { fuelTypeId: 'pendiente' });
        }
    };

    const uniqueSlug = async (name) => {
        const wanted = slugFor(name);
        let candidate = wanted;
        let n = 2;
        while (await store.getOrgBySlug(candidate)) {
            candidate = n <= 50 ? `${wanted}-${n}` : `${wanted}-${uuidv7().slice(0, 8)}`;
            n += 1;
        }
        return candidate;
    };

    // ------------------------------------------------------------- pipeline

    const handle = async (req, res) => {
        const started = Date.now();
        const { pathname: rawPathname, query } = parseUrl(req.url);
        const cors = corsHeaders(req.headers.origin ?? '');
        let pathname = rawPathname.replace(/\/+$/, '') || '/';

        const send = (status, body) => {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...cors });
            res.end(body === null || body === undefined ? '' : JSON.stringify(body));
        };

        try {
            if (req.method === 'OPTIONS') {
                res.writeHead(204, cors);
                res.end();
                return;
            }

            // Ruta: quitar el sufijo de entorno opcional (`/vehicles/prd`).
            const segments = pathname.split('/');
            if (segments.length > 1 && ENV_SUFFIXES.has(segments[segments.length - 1])) {
                segments.pop();
                pathname = segments.join('/') || '/';
            }

            const matches = router.routes.filter(r => r.regex.test(pathname));
            if (!matches.length) throw notFound('Ruta desconocida');
            const route = matches.find(r => r.method === req.method)
                ?? matches.find(r => r.method === 'GET' && req.method === 'HEAD');
            if (!route) {
                throw new HttpError(405, 'method_not_allowed', `Método ${req.method} no permitido en ${pathname}`);
            }

            const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) ? await parseBody(req) : {};
            const ctx = {
                req, url: req.url, body, store,
                query,
                params: Object.fromEntries(route.names.map((name, i) =>
                    [name, decodeURIComponent(pathname.match(route.regex)[i + 1])])),
                ip: req.socket?.remoteAddress ?? null,
                userAgent: req.headers['user-agent'] ?? null,
                method: req.method,
                path: pathname,
            };

            if (route.scope !== 'public') {
                // Token de vínculo (PWA personal): solo rutas 'link' y 'any'.
                const previewToken = bearerToken(req.headers);
                const preview = previewToken ? verifyJwt(previewToken, jwtKey) : null;
                const isLink = preview?.typ === 'link';

                if (route.scope === 'link' || (isLink && route.scope === 'any')) {
                    if (!isLink) throw unauthorized('Se requiere un token de vínculo');
                    Object.assign(ctx, await authenticateLink(preview));
                } else if (route.scope === 'any') {
                    Object.assign(ctx, await authenticate(req));
                    if (!ctx.orgId) throw forbidden('Se requiere una organización activa');
                } else if (isLink) {
                    // Los tokens de vínculo NO abren las rutas de organización.
                    throw unauthorized('Este token solo sirve para el vehículo vinculado');
                } else {
                    Object.assign(ctx, await authenticate(req));
                    if (route.scope === 'org') {
                        if (!ctx.orgId) {
                            if (ctx.memberships.length > 1) {
                                throw new HttpError(400, 'org_required',
                                    'Elige una organización con la cabecera X-Org-Id',
                                    { organizations: ctx.memberships.map(m => ({ id: m.orgId, name: m.orgName, role: m.role })) });
                            }
                            throw forbidden('Se requiere una organización activa');
                        }
                    }
                }
                // La matriz de roles aplica al personal; el token de vínculo
                // decide sus permisos en cada ruta.
                if (route.capability && ctx.authType !== 'link' && !can(ctx.role, route.capability)) {
                    throw forbidden(`El rol "${ctx.role ?? 'desconocido'}" no puede realizar esta acción`);
                }
            }

            const result = (await route.handler(ctx)) ?? {};
            if (result && typeof result === 'object' && result.binary) {
                const {
                    status = 200, mime = 'application/octet-stream', body, filename = null,
                } = result.binary;
                const headers = { 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', ...cors };
                if (body != null) headers['Content-Length'] = String(body.length ?? body.byteLength ?? 0);
                if (filename) {
                    const safe = String(filename).replace(/[^\w.\-]+/g, '_');
                    headers['Content-Disposition'] = `inline; filename="${safe}"`;
                }
                res.writeHead(status, headers);
                res.end(body ?? '');
                log('info', `${req.method} ${pathname} ${status} ${Date.now() - started}ms`);
                return;
            }
            const { status = 200, ...payload } = typeof result === 'object' && !Array.isArray(result)
                ? result : { body: result };
            send(status, status === 204 ? null : payload);
            log('info', `${req.method} ${pathname} ${status} ${Date.now() - started}ms`);
        } catch (error) {
            const status = error instanceof HttpError ? error.status
                : error instanceof ValidationError ? error.status : 500;
            const code = error instanceof HttpError ? error.code
                : error instanceof ValidationError ? error.code : 'internal_error';
            if (status >= 500) log('error', `${req.method} ${pathname} 500`, error);
            send(status, {
                error: error?.message || 'Error interno',
                code,
                trace_id: traceId(),
                ...(error?.fields ? { fields: error.fields } : {}),
            });
        }
    };

    // ------------------------------------------------------------- salud

    const health = async () => ({
        ok: true,
        service: 'obd2-garage',
        version: config.version ?? config.build ?? PACKAGE_VERSION_FALLBACK,
        schema: await schemaVersion(db),
        time: new Date().toISOString(),
    });
    // Bajo la base de la API y también en la raíz para balanceadores/uptime.
    router.add('GET', '/health', { scope: 'public' }, health);
    router.add('GET', '/health', { scope: 'public', absolute: true }, health);

    // ------------------------------------------------------------- sesión

    router.add('POST', '/auth/login', { scope: 'public' }, async (ctx) => {
        if (!consumeLoginAttempt(ctx.ip ?? 'desconocida')) {
            throw tooManyRequests('Demasiados intentos; espera un minuto');
        }
        const { email, password } = validate(LOGIN, ctx.body);
        const user = await store.getUserByEmail(email);
        if (!user || !verifyPassword(password, user.passwordHash ?? DUMMY_HASH)) {
            throw unauthorized('Credenciales inválidas');
        }
        return issueToken(user);
    });

    router.add('POST', '/auth/register', { scope: 'public' }, async (ctx) => {
        if (!config.allowRegistration) throw forbidden('El registro está deshabilitado en este servidor');
        const input = withDefaults(validate(REGISTER, ctx.body), {
            timezone: 'UTC', currency: 'USD', units: 'metric', planCode: 'free',
        });
        if (await store.getUserByEmail(input.email)) throw conflict('Ese correo ya está registrado', 'email_taken');

        const userId = uuidv7();
        const orgId = uuidv7();
        const slug = await uniqueSlug(input.orgName);
        return await transaction(db, async () => {
            const user = await store.createUser({
                id: userId, email: input.email,
                passwordHash: hashPassword(input.password), name: input.name ?? null,
            });
            const org = await store.createOrg({
                id: orgId, name: input.orgName, slug,
                planCode: input.planCode, timezone: input.timezone,
                currency: input.currency, units: input.units,
            });
            const membership = await store.createMembership({ id: uuidv7(), orgId, userId, role: 'owner' });
            await store.writeAudit({
                id: uuidv7(), orgId, actorUserId: userId, actorRole: 'owner',
                action: 'org.create', entity: 'organization', entityId: orgId,
                after: { name: org.name, slug: org.slug, planCode: org.planCode },
                ip: ctx.ip, userAgent: ctx.userAgent,
            });
            return { ...issueToken(user), org, membership };
        });
    });

    router.add('GET', '/auth/me', { scope: 'user' }, (ctx) => ({
        user: ctx.user,
        memberships: ctx.memberships,
        activeOrgId: ctx.orgId ?? null,
    }));

    // ------------------------------------------------------------- organizaciones

    router.add('GET', '/orgs', { scope: 'user' }, async (ctx) => ({
        items: await store.listOrgsForUser(ctx.userId),
    }));

    router.add('POST', '/orgs', { scope: 'user' }, async (ctx) => {
        const input = withDefaults(validate(ORG_CREATE, ctx.body), {
            planCode: 'free', timezone: 'UTC', currency: 'USD', units: 'metric',
        });
        const orgId = uuidv7();
        const slug = await uniqueSlug(input.name);
        return await transaction(db, async () => {
            const org = await store.createOrg({
                id: orgId, name: input.name, slug,
                planCode: input.planCode, timezone: input.timezone,
                currency: input.currency, units: input.units,
            });
            const membership = await store.createMembership({ id: uuidv7(), orgId, userId: ctx.userId, role: 'owner' });
            await audit(ctx, 'org.create', 'organization', orgId, { after: { name: org.name, slug: org.slug } });
            return { org, membership };
        });
    });

    router.add('GET', '/orgs/current', { scope: 'org' }, async (ctx) => ({
        org: await store.getOrg(ctx.orgId),
        membership: ctx.membership,
        counts: {
            locations: await store.countLocations(ctx.orgId),
            vehicles: await store.countVehicles(ctx.orgId),
            members: (await store.listMembers(ctx.orgId)).length,
            customers: await store.countCustomers(ctx.orgId),
        },
    }));

    router.add('PATCH', '/orgs/current', { scope: 'org', capability: 'org.update' }, async (ctx) => {
        const data = validate(ORG_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await store.getOrg(ctx.orgId);
            if (data.status && data.status !== 'active' && !can(ctx.role, 'org.delete')) {
                throw forbidden('Solo el propietario puede suspender o cancelar la organización');
            }
            const org = await store.updateOrg(ctx.orgId, data);
            await audit(ctx, 'org.update', 'organization', ctx.orgId, { before, after: org });
            return { org };
        });
    });

    // ------------------------------------------------------------- ubicaciones

    router.add('GET', '/locations', { scope: 'org', capability: 'location.read' }, async (ctx) => ({
        items: await store.listLocations(ctx.orgId),
    }));

    router.add('POST', '/locations', { scope: 'org', capability: 'location.manage' }, async (ctx) => {
        const input = withDefaults(validate(LOCATION_CREATE, ctx.body), { active: true });
        return await transaction(db, async () => {
            const location = await store.createLocation({ id: uuidv7(), orgId: ctx.orgId, ...input });
            await audit(ctx, 'location.create', 'location', location.id, { after: location });
            return { location };
        });
    });

    router.add('PATCH', '/locations/:id', { scope: 'org', capability: 'location.manage' }, async (ctx) => {
        const data = validate(LOCATION_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await ctx.store.getLocation(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Ubicación no encontrada');
            const location = await ctx.store.updateLocation(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'location.update', 'location', ctx.params.id, { before, after: location });
            return { location };
        });
    });

    router.add('DELETE', '/locations/:id', { scope: 'org', capability: 'location.delete' }, async (ctx) => (
        await transaction(db, async () => {
            const before = await ctx.store.deleteLocation(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Ubicación no encontrada');
            await audit(ctx, 'location.delete', 'location', ctx.params.id, { before });
            return { archived: true };
        })
    ));

    // ------------------------------------------------------------- miembros

    router.add('GET', '/members', { scope: 'org', capability: 'member.read' }, async (ctx) => ({
        items: await ctx.store.listMembers(ctx.orgId),
    }));

    router.add('POST', '/members', { scope: 'org', capability: 'member.manage' }, async (ctx) => {
        const input = validate(MEMBER_CREATE, ctx.body);
        if (input.homeLocationId && !(await ctx.store.getLocation(ctx.orgId, input.homeLocationId))) {
            throw badRequest('La ubicación no pertenece a la organización', { homeLocationId: 'desconocida' });
        }
        return await transaction(db, async () => {
            let user = await ctx.store.getUserByEmail(input.email);
            if (!user) {
                if (!input.password) {
                    throw badRequest('El usuario no existe: define una contraseña provisional', { password: 'requerida' });
                }
                user = await ctx.store.createUser({
                    id: uuidv7(), email: input.email,
                    passwordHash: hashPassword(input.password), name: input.name ?? null,
                });
            } else if (await ctx.store.getMembership(ctx.orgId, user.id)) {
                throw conflict('Ese usuario ya es miembro', 'already_member');
            }
            const membership = await ctx.store.createMembership({
                id: uuidv7(), orgId: ctx.orgId, userId: user.id,
                role: input.role, homeLocationId: input.homeLocationId ?? null,
            });
            await audit(ctx, 'member.create', 'membership', membership.id, {
                after: { email: user.email, role: input.role },
            });
            return { membership, user: publicUser(user) };
        });
    });

    router.add('PATCH', '/members/:id', { scope: 'org', capability: 'member.manage' }, async (ctx) => {
        const data = validate(MEMBER_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await ctx.store.getMembershipById(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Miembro no encontrado');
            const losesOwner = before.role === 'owner' && (data.role ? data.role !== 'owner' : data.status === 'suspended');
            if (losesOwner && await ctx.store.countActiveOwners(ctx.orgId) <= 1) {
                throw conflict('No puedes quitar al único propietario', 'last_owner');
            }
            if (data.homeLocationId && !(await ctx.store.getLocation(ctx.orgId, data.homeLocationId))) {
                throw badRequest('La ubicación no pertenece a la organización', { homeLocationId: 'desconocida' });
            }
            const membership = await ctx.store.updateMembership(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'member.update', 'membership', ctx.params.id, { before, after: membership });
            return { membership };
        });
    });

    router.add('DELETE', '/members/:id', { scope: 'org', capability: 'member.manage' }, async (ctx) => (
        await transaction(db, async () => {
            const before = await ctx.store.getMembershipById(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Miembro no encontrado');
            if (before.role === 'owner' && before.status === 'active' && await ctx.store.countActiveOwners(ctx.orgId) <= 1) {
                throw conflict('No puedes revocar al único propietario', 'last_owner');
            }
            await ctx.store.deleteMembership(ctx.orgId, ctx.params.id);
            await audit(ctx, 'member.revoke', 'membership', ctx.params.id, { before });
            return { revoked: true };
        })
    ));

    // ------------------------------------------------------------- clientes

    router.add('GET', '/customers', { scope: 'org', capability: 'customer.read' }, async (ctx) => {
        const { limit, offset } = pageParams(ctx.query);
        return { items: await ctx.store.listCustomers(ctx.orgId, { q: ctx.query.get('q'), limit, offset }) };
    });

    router.add('POST', '/customers', { scope: 'org', capability: 'customer.create' }, async (ctx) => {
        const input = validate(CUSTOMER_CREATE, ctx.body);
        if (input.userId && !(await ctx.store.getUser(input.userId))) {
            throw badRequest('El usuario vinculado no existe', { userId: 'desconocido' });
        }
        return await transaction(db, async () => {
            if (input.userId && await ctx.store.getCustomerByUser(ctx.orgId, input.userId)) {
                throw conflict('Ese usuario ya está vinculado a otro cliente', 'user_already_linked');
            }
            const customer = await ctx.store.createCustomer({ id: uuidv7(), orgId: ctx.orgId, ...input });
            await audit(ctx, 'customer.create', 'customer', customer.id, { after: customer });
            return { customer };
        });
    });

    router.add('PATCH', '/customers/:id', { scope: 'org', capability: 'customer.update' }, async (ctx) => {
        const data = validate(CUSTOMER_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await ctx.store.getCustomer(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Cliente no encontrado');
            if (data.userId && data.userId !== before.userId) {
                if (!(await ctx.store.getUser(data.userId))) {
                    throw badRequest('El usuario vinculado no existe', { userId: 'desconocido' });
                }
                if (await ctx.store.getCustomerByUser(ctx.orgId, data.userId)) {
                    throw conflict('Ese usuario ya está vinculado a otro cliente', 'user_already_linked');
                }
            }
            const customer = await ctx.store.updateCustomer(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'customer.update', 'customer', ctx.params.id, { before, after: customer });
            return { customer };
        });
    });

    // ------------------------------------------------------------- vehículos

    router.add('GET', '/vehicles', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const { limit, offset } = pageParams(ctx.query);
        const filters = {
            locationId: ctx.query.get('location'),
            status: ctx.query.get('status') || null,
            q: ctx.query.get('q'),
            limit, offset,
            count: ctx.query.get('count') === '1',
        };
        if (filters.status && !['active', 'archived'].includes(filters.status)) {
            throw badRequest('Estado desconocido', { status: 'usar active|archived' });
        }
        if (ctx.role === 'customer') {
            // Un cliente solo ve los vehículos donde es el propietario registrado.
            const own = await ctx.store.getCustomerByUser(ctx.orgId, ctx.userId);
            if (!own) return { items: [], ...(filters.count ? { total: 0 } : {}) };
            filters.customerId = own.id;
        }
        return await ctx.store.listVehicles(ctx.orgId, filters);
    });

    router.add('POST', '/vehicles', { scope: 'org', capability: 'vehicle.create' }, async (ctx) => {
        const input = validate(VEHICLE_CREATE, ctx.body);
        await assertReferences(ctx, input);
        if (input.vin && await ctx.store.findVehicleByVin(ctx.orgId, input.vin)) {
            throw conflict('Ya existe un vehículo con ese VIN', 'vin_exists');
        }
        return await transaction(db, async () => {
            const vehicle = await ctx.store.createVehicle({
                id: uuidv7(), orgId: ctx.orgId, ...input, createdBy: ctx.userId,
            });
            await audit(ctx, 'vehicle.create', 'vehicle', vehicle.id, { after: vehicle });
            return { vehicle };
        });
    });

    router.add('GET', '/vehicles/:id', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const vehicle = await ctx.store.getVehicle(ctx.orgId, ctx.params.id);
        // 404 (no 403) para no filtrar la existencia de recursos ajenos.
        if (!vehicle || !canAccessVehicle({ role: ctx.role, userId: ctx.userId }, vehicle)) {
            throw notFound('Vehículo no encontrado');
        }
        return { vehicle };
    });

    router.add('PATCH', '/vehicles/:id', { scope: 'org', capability: 'vehicle.update' }, async (ctx) => {
        const data = validate(VEHICLE_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await ctx.store.getVehicle(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Vehículo no encontrado');
            await assertReferences(ctx, data);
            if (data.vin && data.vin !== before.vin && await ctx.store.findVehicleByVin(ctx.orgId, data.vin)) {
                throw conflict('Ya existe un vehículo con ese VIN', 'vin_exists');
            }
            const vehicle = await ctx.store.updateVehicle(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'vehicle.update', 'vehicle', ctx.params.id, { before, after: vehicle });
            return { vehicle };
        });
    });

    router.add('DELETE', '/vehicles/:id', { scope: 'org', capability: 'vehicle.archive' }, async (ctx) => (
        await transaction(db, async () => {
            const before = await ctx.store.archiveVehicle(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Vehículo no encontrado');
            await audit(ctx, 'vehicle.archive', 'vehicle', ctx.params.id, { before });
            return { archived: true };
        })
    ));

    // ------------------------------------------------------------- administración

    router.add('GET', '/admin/audit', { scope: 'org', capability: 'audit.read' }, async (ctx) => {
        const { limit } = pageParams(ctx.query);
        return {
            items: await ctx.store.listAudit(ctx.orgId, {
                limit,
                entity: ctx.query.get('entity'),
                entityId: ctx.query.get('entityId'),
            }),
        };
    });

    /**
     * Purga de retención por fechas (docs §6.1 y §8.5): manual, owner/admin,
     * con confirmación en dos pasos (dryRun) y auditoría. Los tombstones se
     * conservan AL MENOS 180 días, así que `days` tiene ese suelo.
     */
    router.add('POST', '/admin/retention/purge', { scope: 'org', capability: 'purge' }, async (ctx) => {
        const days = Number(ctx.body?.days);
        const dryRun = ctx.body?.dryRun === true;
        let before;
        if (ctx.body?.before) {
            const parsed = Date.parse(ctx.body.before);
            if (!Number.isFinite(parsed)) throw badRequest('before debe ser una fecha ISO', { before: 'iso' });
            before = new Date(parsed).toISOString();
        } else if (Number.isFinite(days)) {
            if (days < 180) {
                throw badRequest('Los tombstones se conservan al menos 180 días (docs §7.1)', { days: 'mínimo 180' });
            }
            before = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
        } else {
            throw badRequest('Indica days (≥ 180) o before (fecha ISO)', { days: 'requerido' });
        }
        const result = await store.purgeRetention(ctx.orgId, {
            before,
            batchSize: config.purgeBatchSize,
            dryRun,
        });
        if (!dryRun) {
            await audit(ctx, 'admin.purge', 'retention', ctx.orgId, { after: { before, ...result } });
        }
        return { dryRun, before, ...result };
    });

    /**
     * Purga de datos de negocio por fechas (docs §4.9, §8.5): manual, owner/admin,
     * con confirmación en dos pasos (dryRun) y auditoría.
     * Purga: fuel_entry, expense, maintenance_record, maintenance_plan (inactivos),
     * dtc_event, anomaly, recording, attachment, reminder, notification.
     * NO purga: vehicle, customer, app_user, organization, membership, catalogs.
     */
    router.add('POST', '/admin/business-data/purge', { scope: 'org', capability: 'purge' }, async (ctx) => {
        let from, to;
        if (ctx.body?.from) {
            const parsed = Date.parse(ctx.body.from);
            if (!Number.isFinite(parsed)) throw badRequest('from debe ser una fecha ISO', { from: 'iso' });
            from = new Date(parsed).toISOString().slice(0, 10);
        }
        if (ctx.body?.to) {
            const parsed = Date.parse(ctx.body.to);
            if (!Number.isFinite(parsed)) throw badRequest('to debe ser una fecha ISO', { to: 'iso' });
            to = new Date(parsed).toISOString().slice(0, 10);
        }
        if (!from && !to) throw badRequest('Indica from y/o to (fechas ISO)', { from: 'requerido', to: 'requerido' });
        const dryRun = ctx.body?.dryRun === true;
        const batchSize = Math.max(1, Math.min(Number(ctx.body?.batchSize) || config.purgeBatchSize, 10_000));
        const result = await store.purgeBusinessData(ctx.orgId, { from, to, batchSize, dryRun });
        if (!dryRun) {
            await audit(ctx, 'admin.purge', 'business_data', ctx.orgId, { after: { from, to, ...result } });
        }
        return { dryRun, from, to, batchSize, ...result };
    });

    // ------------------------------------------------------------- libro del taller

    registerBookRoutes(router, { store, db, audit });

    // ------------------------------------------------------------- sincronización

    registerSyncRoutes(router, { store, db, audit });

    // ------------------------------------------------- emparejamiento (§7.6)

    registerLinkRoutes(router, { store, db, audit, jwtKey, consumePairingAttempt });

    // ------------------------------------------- diagnóstico y grabaciones (§8.6)

    registerDiagnosticsRoutes(router, { store, db, audit });
    registerAttachmentRoutes(router, { store, db, audit });
    registerReminderRoutes(router, { store, db, audit });
    registerNotificationRoutes(router, { store, db, audit, config });
    registerBillingRoutes(router, { store, db, audit, config });

    return { handle, store, config, jwtKey, router };
}

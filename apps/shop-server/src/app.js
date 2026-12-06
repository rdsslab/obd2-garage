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
import { readFileSync } from 'node:fs';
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
} from './errors.js';
import { bearerToken, verifyJwt, signJwt, hashPassword, verifyPassword } from './auth.js';
import { transaction, schemaVersion } from './db.js';
import { createStore } from './data.js';
import { registerBookRoutes } from './routes-book.js';
import { registerSyncRoutes } from './routes-sync.js';
import { registerLinkRoutes } from './routes-links.js';
import { registerDiagnosticsRoutes } from './routes-diagnostics.js';
import { registerAttachmentRoutes } from './routes-attachments.js';
import { registerReminderRoutes } from './routes-reminders.js';
import { registerNotificationRoutes } from './routes-notifications.js';
import { registerBillingRoutes } from './routes-billing.js';

/** Versión del paquete para /health y el panel de conexión. */
const PACKAGE_VERSION = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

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
        const raw = Buffer.concat(chunks).toString('utf8');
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
    const authenticate = (req) => {
        const token = bearerToken(req.headers);
        if (!token) throw unauthorized('Falta el token Bearer');
        const payload = verifyJwt(token, jwtKey);
        if (!payload) throw unauthorized('Token inválido o expirado');
        const user = store.getUser(payload.sub);
        if (!user) throw unauthorized('El usuario ya no existe');

        const memberships = store.listOrgsForUser(user.id).map(row => ({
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
    const authenticateLink = (payload) => {
        const link = store.getVehicleLinkById(payload.sub);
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
    const audit = (ctx, action, entity, entityId, { before = null, after = null, changeLog = true } = {}) => {
        ctx.store.writeAudit({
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
        ctx.store.logChange({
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
    const assertReferences = (ctx, input) => {
        if (input.homeLocationId && !ctx.store.getLocation(ctx.orgId, input.homeLocationId)) {
            throw badRequest('La ubicación no pertenece a la organización', { homeLocationId: 'desconocida' });
        }
        if (input.customerId && !ctx.store.getCustomer(ctx.orgId, input.customerId)) {
            throw badRequest('El cliente no pertenece a la organización', { customerId: 'desconocido' });
        }
        if (input.fuelTypeId) {
            // Los catálogos llegan en la siguiente entrega; mientras tanto no se
            // aceptan identificadores de combustible.
            throw badRequest('Catálogo de combustible no disponible todavía', { fuelTypeId: 'pendiente' });
        }
    };

    const uniqueSlug = (name) => {
        const wanted = slugFor(name);
        let candidate = wanted;
        let n = 2;
        while (store.getOrgBySlug(candidate)) {
            candidate = n <= 50 ? `${wanted}-${n}` : `${wanted}-${uuidv7().slice(0, 8)}`;
            n += 1;
        }
        return candidate;
    };

    // ------------------------------------------------------------- pipeline

    const handle = async (req, res) => {
        const started = Date.now();
        const url = new URL(req.url, 'http://localhost');
        const cors = corsHeaders(req.headers.origin ?? '');
        let pathname = url.pathname.replace(/\/+$/, '') || '/';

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
                req, url, body, store,
                query: url.searchParams,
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
                    Object.assign(ctx, authenticateLink(preview));
                } else if (route.scope === 'any') {
                    Object.assign(ctx, authenticate(req));
                    if (!ctx.orgId) throw forbidden('Se requiere una organización activa');
                } else if (isLink) {
                    // Los tokens de vínculo NO abren las rutas de organización.
                    throw unauthorized('Este token solo sirve para el vehículo vinculado');
                } else {
                    Object.assign(ctx, authenticate(req));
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

    const health = () => ({
        ok: true,
        service: 'obd2-garage',
        version: PACKAGE_VERSION,
        schema: schemaVersion(db),
        time: new Date().toISOString(),
    });
    // Bajo la base de la API y también en la raíz para balanceadores/uptime.
    router.add('GET', '/health', { scope: 'public' }, health);
    router.add('GET', '/health', { scope: 'public', absolute: true }, health);

    // ------------------------------------------------------------- sesión

    router.add('POST', '/auth/login', { scope: 'public' }, (ctx) => {
        if (!consumeLoginAttempt(ctx.ip ?? 'desconocida')) {
            throw tooManyRequests('Demasiados intentos; espera un minuto');
        }
        const { email, password } = validate(LOGIN, ctx.body);
        const user = store.getUserByEmail(email);
        if (!user || !verifyPassword(password, user.passwordHash ?? DUMMY_HASH)) {
            throw unauthorized('Credenciales inválidas');
        }
        return issueToken(user);
    });

    router.add('POST', '/auth/register', { scope: 'public' }, (ctx) => {
        if (!config.allowRegistration) throw forbidden('El registro está deshabilitado en este servidor');
        const input = withDefaults(validate(REGISTER, ctx.body), {
            timezone: 'UTC', currency: 'USD', units: 'metric', planCode: 'free',
        });
        if (store.getUserByEmail(input.email)) throw conflict('Ese correo ya está registrado', 'email_taken');

        const userId = uuidv7();
        const orgId = uuidv7();
        const slug = uniqueSlug(input.orgName);
        return transaction(db, () => {
            const user = store.createUser({
                id: userId, email: input.email,
                passwordHash: hashPassword(input.password), name: input.name ?? null,
            });
            const org = store.createOrg({
                id: orgId, name: input.orgName, slug,
                planCode: input.planCode, timezone: input.timezone,
                currency: input.currency, units: input.units,
            });
            const membership = store.createMembership({ id: uuidv7(), orgId, userId, role: 'owner' });
            store.writeAudit({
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

    router.add('GET', '/orgs', { scope: 'user' }, (ctx) => ({
        items: store.listOrgsForUser(ctx.userId),
    }));

    router.add('POST', '/orgs', { scope: 'user' }, (ctx) => {
        const input = withDefaults(validate(ORG_CREATE, ctx.body), {
            planCode: 'free', timezone: 'UTC', currency: 'USD', units: 'metric',
        });
        const orgId = uuidv7();
        const slug = uniqueSlug(input.name);
        return transaction(db, () => {
            const org = store.createOrg({
                id: orgId, name: input.name, slug,
                planCode: input.planCode, timezone: input.timezone,
                currency: input.currency, units: input.units,
            });
            const membership = store.createMembership({ id: uuidv7(), orgId, userId: ctx.userId, role: 'owner' });
            audit(ctx, 'org.create', 'organization', orgId, { after: { name: org.name, slug: org.slug } });
            return { org, membership };
        });
    });

    router.add('GET', '/orgs/current', { scope: 'org' }, (ctx) => ({
        org: store.getOrg(ctx.orgId),
        membership: ctx.membership,
        counts: {
            locations: store.countLocations(ctx.orgId),
            vehicles: store.countVehicles(ctx.orgId),
            members: store.listMembers(ctx.orgId).length,
            customers: store.countCustomers(ctx.orgId),
        },
    }));

    router.add('PATCH', '/orgs/current', { scope: 'org', capability: 'org.update' }, (ctx) => {
        const data = validate(ORG_UPDATE, ctx.body, { partial: true });
        return transaction(db, () => {
            const before = store.getOrg(ctx.orgId);
            if (data.status && data.status !== 'active' && !can(ctx.role, 'org.delete')) {
                throw forbidden('Solo el propietario puede suspender o cancelar la organización');
            }
            const org = store.updateOrg(ctx.orgId, data);
            audit(ctx, 'org.update', 'organization', ctx.orgId, { before, after: org });
            return { org };
        });
    });

    // ------------------------------------------------------------- ubicaciones

    router.add('GET', '/locations', { scope: 'org', capability: 'location.read' }, (ctx) => ({
        items: store.listLocations(ctx.orgId),
    }));

    router.add('POST', '/locations', { scope: 'org', capability: 'location.manage' }, (ctx) => {
        const input = withDefaults(validate(LOCATION_CREATE, ctx.body), { active: true });
        return transaction(db, () => {
            const location = store.createLocation({ id: uuidv7(), orgId: ctx.orgId, ...input });
            audit(ctx, 'location.create', 'location', location.id, { after: location });
            return { location };
        });
    });

    router.add('PATCH', '/locations/:id', { scope: 'org', capability: 'location.manage' }, (ctx) => {
        const data = validate(LOCATION_UPDATE, ctx.body, { partial: true });
        return transaction(db, () => {
            const before = ctx.store.getLocation(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Ubicación no encontrada');
            const location = ctx.store.updateLocation(ctx.orgId, ctx.params.id, data);
            audit(ctx, 'location.update', 'location', ctx.params.id, { before, after: location });
            return { location };
        });
    });

    router.add('DELETE', '/locations/:id', { scope: 'org', capability: 'location.delete' }, (ctx) => (
        transaction(db, () => {
            const before = ctx.store.deleteLocation(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Ubicación no encontrada');
            audit(ctx, 'location.delete', 'location', ctx.params.id, { before });
            return { archived: true };
        })
    ));

    // ------------------------------------------------------------- miembros

    router.add('GET', '/members', { scope: 'org', capability: 'member.read' }, (ctx) => ({
        items: ctx.store.listMembers(ctx.orgId),
    }));

    router.add('POST', '/members', { scope: 'org', capability: 'member.manage' }, (ctx) => {
        const input = validate(MEMBER_CREATE, ctx.body);
        if (input.homeLocationId && !ctx.store.getLocation(ctx.orgId, input.homeLocationId)) {
            throw badRequest('La ubicación no pertenece a la organización', { homeLocationId: 'desconocida' });
        }
        return transaction(db, () => {
            let user = ctx.store.getUserByEmail(input.email);
            if (!user) {
                if (!input.password) {
                    throw badRequest('El usuario no existe: define una contraseña provisional', { password: 'requerida' });
                }
                user = ctx.store.createUser({
                    id: uuidv7(), email: input.email,
                    passwordHash: hashPassword(input.password), name: input.name ?? null,
                });
            } else if (ctx.store.getMembership(ctx.orgId, user.id)) {
                throw conflict('Ese usuario ya es miembro', 'already_member');
            }
            const membership = ctx.store.createMembership({
                id: uuidv7(), orgId: ctx.orgId, userId: user.id,
                role: input.role, homeLocationId: input.homeLocationId ?? null,
            });
            audit(ctx, 'member.create', 'membership', membership.id, {
                after: { email: user.email, role: input.role },
            });
            return { membership, user: publicUser(user) };
        });
    });

    router.add('PATCH', '/members/:id', { scope: 'org', capability: 'member.manage' }, (ctx) => {
        const data = validate(MEMBER_UPDATE, ctx.body, { partial: true });
        return transaction(db, () => {
            const before = ctx.store.getMembershipById(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Miembro no encontrado');
            const losesOwner = before.role === 'owner' && (data.role ? data.role !== 'owner' : data.status === 'suspended');
            if (losesOwner && ctx.store.countActiveOwners(ctx.orgId) <= 1) {
                throw conflict('No puedes quitar al único propietario', 'last_owner');
            }
            if (data.homeLocationId && !ctx.store.getLocation(ctx.orgId, data.homeLocationId)) {
                throw badRequest('La ubicación no pertenece a la organización', { homeLocationId: 'desconocida' });
            }
            const membership = ctx.store.updateMembership(ctx.orgId, ctx.params.id, data);
            audit(ctx, 'member.update', 'membership', ctx.params.id, { before, after: membership });
            return { membership };
        });
    });

    router.add('DELETE', '/members/:id', { scope: 'org', capability: 'member.manage' }, (ctx) => (
        transaction(db, () => {
            const before = ctx.store.getMembershipById(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Miembro no encontrado');
            if (before.role === 'owner' && before.status === 'active' && ctx.store.countActiveOwners(ctx.orgId) <= 1) {
                throw conflict('No puedes revocar al único propietario', 'last_owner');
            }
            ctx.store.deleteMembership(ctx.orgId, ctx.params.id);
            audit(ctx, 'member.revoke', 'membership', ctx.params.id, { before });
            return { revoked: true };
        })
    ));

    // ------------------------------------------------------------- clientes

    router.add('GET', '/customers', { scope: 'org', capability: 'customer.read' }, (ctx) => {
        const { limit, offset } = pageParams(ctx.query);
        return { items: ctx.store.listCustomers(ctx.orgId, { q: ctx.query.get('q'), limit, offset }) };
    });

    router.add('POST', '/customers', { scope: 'org', capability: 'customer.create' }, (ctx) => {
        const input = validate(CUSTOMER_CREATE, ctx.body);
        if (input.userId && !ctx.store.getUser(input.userId)) {
            throw badRequest('El usuario vinculado no existe', { userId: 'desconocido' });
        }
        return transaction(db, () => {
            if (input.userId && ctx.store.getCustomerByUser(ctx.orgId, input.userId)) {
                throw conflict('Ese usuario ya está vinculado a otro cliente', 'user_already_linked');
            }
            const customer = ctx.store.createCustomer({ id: uuidv7(), orgId: ctx.orgId, ...input });
            audit(ctx, 'customer.create', 'customer', customer.id, { after: customer });
            return { customer };
        });
    });

    router.add('PATCH', '/customers/:id', { scope: 'org', capability: 'customer.update' }, (ctx) => {
        const data = validate(CUSTOMER_UPDATE, ctx.body, { partial: true });
        return transaction(db, () => {
            const before = ctx.store.getCustomer(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Cliente no encontrado');
            if (data.userId && data.userId !== before.userId) {
                if (!ctx.store.getUser(data.userId)) {
                    throw badRequest('El usuario vinculado no existe', { userId: 'desconocido' });
                }
                if (ctx.store.getCustomerByUser(ctx.orgId, data.userId)) {
                    throw conflict('Ese usuario ya está vinculado a otro cliente', 'user_already_linked');
                }
            }
            const customer = ctx.store.updateCustomer(ctx.orgId, ctx.params.id, data);
            audit(ctx, 'customer.update', 'customer', ctx.params.id, { before, after: customer });
            return { customer };
        });
    });

    // ------------------------------------------------------------- vehículos

    router.add('GET', '/vehicles', { scope: 'org', capability: 'vehicle.read' }, (ctx) => {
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
            const own = ctx.store.getCustomerByUser(ctx.orgId, ctx.userId);
            if (!own) return { items: [], ...(filters.count ? { total: 0 } : {}) };
            filters.customerId = own.id;
        }
        return ctx.store.listVehicles(ctx.orgId, filters);
    });

    router.add('POST', '/vehicles', { scope: 'org', capability: 'vehicle.create' }, (ctx) => {
        const input = validate(VEHICLE_CREATE, ctx.body);
        assertReferences(ctx, input);
        if (input.vin && ctx.store.findVehicleByVin(ctx.orgId, input.vin)) {
            throw conflict('Ya existe un vehículo con ese VIN', 'vin_exists');
        }
        return transaction(db, () => {
            const vehicle = ctx.store.createVehicle({
                id: uuidv7(), orgId: ctx.orgId, ...input, createdBy: ctx.userId,
            });
            audit(ctx, 'vehicle.create', 'vehicle', vehicle.id, { after: vehicle });
            return { vehicle };
        });
    });

    router.add('GET', '/vehicles/:id', { scope: 'org', capability: 'vehicle.read' }, (ctx) => {
        const vehicle = ctx.store.getVehicle(ctx.orgId, ctx.params.id);
        // 404 (no 403) para no filtrar la existencia de recursos ajenos.
        if (!vehicle || !canAccessVehicle({ role: ctx.role, userId: ctx.userId }, vehicle)) {
            throw notFound('Vehículo no encontrado');
        }
        return { vehicle };
    });

    router.add('PATCH', '/vehicles/:id', { scope: 'org', capability: 'vehicle.update' }, (ctx) => {
        const data = validate(VEHICLE_UPDATE, ctx.body, { partial: true });
        return transaction(db, () => {
            const before = ctx.store.getVehicle(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Vehículo no encontrado');
            assertReferences(ctx, data);
            if (data.vin && data.vin !== before.vin && ctx.store.findVehicleByVin(ctx.orgId, data.vin)) {
                throw conflict('Ya existe un vehículo con ese VIN', 'vin_exists');
            }
            const vehicle = ctx.store.updateVehicle(ctx.orgId, ctx.params.id, data);
            audit(ctx, 'vehicle.update', 'vehicle', ctx.params.id, { before, after: vehicle });
            return { vehicle };
        });
    });

    router.add('DELETE', '/vehicles/:id', { scope: 'org', capability: 'vehicle.archive' }, (ctx) => (
        transaction(db, () => {
            const before = ctx.store.archiveVehicle(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Vehículo no encontrado');
            audit(ctx, 'vehicle.archive', 'vehicle', ctx.params.id, { before });
            return { archived: true };
        })
    ));

    // ------------------------------------------------------------- administración

    router.add('GET', '/admin/audit', { scope: 'org', capability: 'audit.read' }, (ctx) => {
        const { limit } = pageParams(ctx.query);
        return {
            items: ctx.store.listAudit(ctx.orgId, {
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
    router.add('POST', '/admin/retention/purge', { scope: 'org', capability: 'purge' }, (ctx) => {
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
        const result = store.purgeRetention(ctx.orgId, {
            before,
            batchSize: config.purgeBatchSize,
            dryRun,
        });
        if (!dryRun) {
            audit(ctx, 'admin.purge', 'retention', ctx.orgId, { after: { before, ...result } });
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
    router.add('POST', '/admin/business-data/purge', { scope: 'org', capability: 'purge' }, (ctx) => {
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
        const result = store.purgeBusinessData(ctx.orgId, { from, to, batchSize, dryRun });
        if (!dryRun) {
            audit(ctx, 'admin.purge', 'business_data', ctx.orgId, { after: { from, to, ...result } });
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

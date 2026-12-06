/**
 * Utilidades compartidas por todos los handlers.
 */
import { Op } from 'sequelize';
import { v7 as uuidv7 } from 'uuid';

/** Errores estándar OpenFusionAPI */
export class OFError extends Error {
    constructor(code, message, details = null, status = 400) {
        super(message);
        this.code = code;
        this.details = details;
        this.status = status;
    }
}

export const badRequest = (message, details) => new OFError('bad_request', message, details, 400);
export const unauthorized = (message = 'No autorizado') => new OFError('unauthorized', message, null, 401);
export const forbidden = (message = 'Prohibido') => new OFError('forbidden', message, null, 403);
export const notFound = (message = 'No encontrado') => new OFError('not_found', message, null, 404);
export const conflict = (message, details) => new OFError('conflict', message, details, 409);
export const tooLarge = (message = 'Cuerpo demasiado grande') => new OFError('payload_too_large', message, null, 413);
export const rateLimited = (message = 'Demasiadas peticiones') => new OFError('rate_limited', message, null, 429);

/** Wrapper para handlers async con captura de errores */
export const asyncHandler = (fn) => async (req, res, ctx) => {
    try {
        await fn(req, res, ctx);
    } catch (err) {
        if (err instanceof OFError) {
            return res.status(err.status).json({
                error: err.message,
                code: err.code,
                ...(err.details && { details: err.details }),
            });
        }
        console.error('[handler error]', err);
        return res.status(500).json({ error: 'Error interno', code: 'internal_error' });
    }
};

/** Resuelve orgId desde la membresía activa del usuario */
export async function resolveOrgId(req, { Membership }) {
    const platformUser = req.openfusionapi?.user;
    if (!platformUser?.admin?.iduser) {
        throw unauthorized('Usuario de plataforma no resuelto');
    }

    const membership = await Membership.findOne({
        where: {
            user_id: platformUser.admin.iduser,
            status: 'active',
            deleted_at: null,
        },
        include: [{
            association: 'organization',
            where: { deleted_at: null },
            required: true,
        }],
        order: [['created_at', 'DESC']],
    });

    if (!membership) {
        throw forbidden('Sin membresía activa en ninguna organización');
    }

    // Permitir override por header X-Org-Id (para admins multi-org)
    const headerOrgId = req.headers['x-org-id'];
    if (headerOrgId) {
        const allowed = await Membership.findOne({
            where: {
                user_id: platformUser.admin.iduser,
                org_id: headerOrgId,
                status: 'active',
                deleted_at: null,
            },
        });
        if (!allowed) throw forbidden('No tienes acceso a esa organización');
        return headerOrgId;
    }

    return membership.org_id;
}

/** Verifica capacidad/permiso basado en rol de membresía */
export function requireCapability(membership, capability) {
    const CAPABILITIES = {
        owner: ['*'],
        admin: ['vehicle.read', 'vehicle.write', 'vehicle.archive', 'cost.write', 'catalog.manage', 'member.read', 'member.manage', 'org.update', 'location.read', 'location.manage', 'dtc.write', 'recording.write', 'attachment.write', 'audit.read', 'purge', 'billing.manage'],
        technician: ['vehicle.read', 'vehicle.write', 'cost.write', 'location.read', 'dtc.write', 'recording.write', 'attachment.write'],
        reception: ['vehicle.read', 'vehicle.write', 'location.read'],
        customer: ['vehicle.read', 'location.read'],
    };
    const caps = CAPABILITIES[membership.role] || [];
    if (capability === '*') return true;
    if (caps.includes('*')) return true;
    if (!caps.includes(capability)) {
        throw forbidden(`Requiere capacidad: ${capability}`);
    }
}

/** Verifica acceso a vehículo (dueño, admin, o customer vinculado) */
export async function canAccessVehicle(membership, vehicle, { Vehicle, Customer } = {}) {
    if (['owner', 'admin'].includes(membership.role)) return true;
    if (membership.role === 'technician') return true; // técnico ve todos los vehículos de la org

    if (membership.role === 'customer') {
        if (!Vehicle || !Customer) throw new Error('Modelos requeridos');
        const customer = await Customer.findOne({ where: { user_id: membership.user_id, deleted_at: null } });
        if (!customer) return false;
        return vehicle.customer_id === customer.id;
    }
    return false;
}

/** Paginación estándar */
export function paginate(query, defaults = { limit: 50, maxLimit: 200 }) {
    const limit = Math.min(Math.max(1, parseInt(query.limit) || defaults.limit), defaults.maxLimit);
    const offset = Math.max(0, parseInt(query.offset) || 0);
    return { limit, offset };
}

/** Filtros de fecha estándar */
export function dateFilters(query, field = 'created_at') {
    const filters = {};
    if (query.from) filters[field] = { [Op.gte]: new Date(query.from) };
    if (query.to) filters[field] = { ...filters[field], [Op.lte]: new Date(query.to) };
    return Object.keys(filters).length ? filters : null;
}

/** Filtros de vehículo para listados (customer ve solo los suyos) */
export async function vehicleListFilters(membership, query, { Vehicle, Customer }) {
    const where = { deleted_at: null };
    if (query.vehicle) where.id = query.vehicle;
    if (query.location) where.home_location_id = query.location;

    if (membership.role === 'customer') {
        const customer = await Customer.findOne({ where: { user_id: membership.user_id, deleted_at: null } });
        if (!customer) return { where: { id: null } }; // empty result
        where.customer_id = customer.id;
    }
    return where;
}

/** Genera UUID v7 */
export function generateId() {
    return uuidv7();
}

/** Now ISO string */
export const nowIso = () => new Date().toISOString();

/** Audita acción */
export async function audit({ AuditEvent }, { orgId, userId, role, action, entity, entityId, before, after, ip, userAgent }) {
    await AuditEvent.create({
        id: generateId(),
        org_id: orgId,
        actor_user_id: userId,
        actor_role: role,
        action,
        entity,
        entity_id: entityId,
        before_json: before,
        after_json: after,
        ip,
        user_agent: userAgent,
    });
}
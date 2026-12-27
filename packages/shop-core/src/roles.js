/**
 * Roles y permisos del taller.
 *
 * Una sola matriz, pura y testeable, usada por el servidor y (más adelante)
 * por la PWA de taller para ocultar acciones. El servidor SIEMPRE vuelve a
 * comprobar el permiso: la UI no es una frontera de seguridad.
 *
 * El alcance de cada rol está en docs/ARQUITECTURA_SAAS.md §3.2.
 */

export const ROLES = Object.freeze(['owner', 'admin', 'technician', 'reception', 'customer']);

/** Roles con acceso completo al negocio (no implica facturación). */
export const MANAGEMENT_ROLES = Object.freeze(['owner', 'admin']);

/**
 * Capacidad → roles que la tienen. Las capacidades son granulares a propósito:
 * añadir una ruta nueva obliga a decidir quién puede usarla.
 */
const GRANTS = Object.freeze({
    'org.read': ['owner', 'admin', 'technician', 'reception', 'customer'],
    'org.update': ['owner', 'admin'],
    'org.delete': ['owner'],

    'member.read': ['owner', 'admin'],
    'member.manage': ['owner', 'admin'],

    'location.read': ['owner', 'admin', 'technician', 'reception', 'customer'],
    'location.manage': ['owner', 'admin'],
    'location.delete': ['owner'],

    'vehicle.read': ['owner', 'admin', 'technician', 'reception', 'customer'],
    'vehicle.create': ['owner', 'admin', 'technician', 'reception'],
    'vehicle.update': ['owner', 'admin', 'technician'],
    'vehicle.archive': ['owner', 'admin'],

    'customer.read': ['owner', 'admin', 'technician', 'reception'],
    'customer.create': ['owner', 'admin', 'reception'],
    'customer.update': ['owner', 'admin', 'reception'],

    'cost.write': ['owner', 'admin', 'technician'],
    'cost.edit.any': ['owner', 'admin'],
    'cost.edit.own': ['owner', 'admin', 'technician'],
    // Desactivar un plan de mantenimiento (docs §8.5) es solo de admins.
    'maintenance.plan.delete': ['owner', 'admin'],

    'catalog.read': ['owner', 'admin', 'technician', 'reception', 'customer'],
    'catalog.manage': ['owner', 'admin'],

    'dtc.write': ['owner', 'admin', 'technician', 'customer'],
    'recording.write': ['owner', 'admin', 'technician', 'customer'],
    'attachment.write': ['owner', 'admin', 'technician'],

    'audit.read': ['owner', 'admin'],
    'purge': ['owner', 'admin'],
    'billing.manage': ['owner'],

    'sync.push': ['owner', 'admin', 'technician', 'reception', 'customer'],
    'sync.pull': ['owner', 'admin', 'technician', 'reception', 'customer'],

    'link.read':  ['owner', 'admin', 'technician', 'reception', 'customer'],
    'link.accept': ['customer', 'owner', 'admin', 'technician'],
    'link.revoke': ['owner', 'admin'],
});

export const CAPABILITIES = Object.freeze(Object.keys(GRANTS));

/** Capacidades efectivas de un rol (lista congelada, ordenada). */
export function capabilitiesOf(role) {
    if (!ROLES.includes(role)) return Object.freeze([]);
    return Object.freeze(CAPABILITIES.filter(cap => GRANTS[cap].includes(role)));
}

/** ¿El rol tiene la capacidad? Un rol desconocido nunca la tiene. */
export function can(role, capability) {
    const allowed = GRANTS[capability];
    return Array.isArray(allowed) && allowed.includes(role);
}

/** Lanza si el rol no tiene la capacidad. Pensado para guardas del servidor. */
export function assertCan(role, capability) {
    if (!can(role, capability)) {
        const error = new Error(`El rol "${role}" no puede realizar "${capability}"`);
        error.code = 'forbidden';
        error.status = 403;
        throw error;
    }
}

/**
 * Regla de costos: editar o borrar un costo solo lo puede hacer su autor o un
 * `owner`/`admin`. `reception` y `customer` nunca, ni siquiera los propios.
 *
 * @param {{role: string, actorId?: string|null, authorId?: string|null}} input
 */
export function canMutateCost({ role, actorId = null, authorId = null } = {}) {
    if (can(role, 'cost.edit.any')) return true;
    if (!can(role, 'cost.edit.own')) return false;
    return Boolean(actorId) && String(actorId) === String(authorId ?? '');
}

/** Alias explícitos para que las rutas se lean bien. */
export const canEditCost = canMutateCost;
export const canDeleteCost = canMutateCost;

/**
 * Elige la membresía activa de un usuario.
 *
 * Regla: si el cliente pide una organización (`X-Org-Id`), tiene que ser una
 * membresía activa suya; si no pide ninguna y solo hay una, se usa; si hay
 * varias, la API exige elegir. Nunca se acepta `org_id` del cuerpo.
 *
 * @returns {{membership: object} | {error: 'required'|'forbidden', memberships: object[]}}
 */
export function resolveActiveMembership(memberships, requestedOrgId = null) {
    const active = (Array.isArray(memberships) ? memberships : [])
        .filter(m => m && m.status === 'active' && m.orgId);

    if (requestedOrgId) {
        const match = active.find(m => m.orgId === requestedOrgId);
        return match ? { membership: match } : { error: 'forbidden', memberships: active };
    }
    if (active.length === 1) return { membership: active[0] };
    if (active.length === 0) return { error: 'forbidden', memberships: [] };
    return { error: 'required', memberships: active };
}

/**
 * ¿Puede el actor tocar este vehículo?
 *
 * `owner`/`admin`/`technician`/`reception` ven todos los vehículos de la
 * organización (la ubicación no aísla datos). Un `customer` solo los suyos,
 * ya sea porque el vehículo apunta a su ficha de cliente o porque existe un
 * vínculo activo de emparejamiento.
 *
 * @param {{role: string, userId?: string|null}} actor
 * @param {{customerUserId?: string|null, linkedUserIds?: string[]}} vehicle
 */
export function canAccessVehicle(actor, vehicle = {}) {
    if (!actor || !ROLES.includes(actor.role)) return false;
    if (actor.role !== 'customer') return can(actor.role, 'vehicle.read');
    const userId = actor.userId ? String(actor.userId) : '';
    if (!userId) return false;
    if (vehicle.customerUserId && String(vehicle.customerUserId) === userId) return true;
    return (vehicle.linkedUserIds ?? []).some(id => String(id) === userId);
}

/** ¿El rol puede ver datos de clientes (fichas de propietario)? */
export function canReadCustomers(role) {
    return can(role, 'customer.read');
}

/** ¿El rol administra la organización (miembros, catálogos, purga)? */
export function isManagement(role) {
    return MANAGEMENT_ROLES.includes(role);
}

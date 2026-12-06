/**
 * Handlers de organización: onboarding, settings, members, locations.
 */
import { asyncHandler, resolveOrgId, requireCapability, generateId, nowIso, audit, badRequest, notFound, conflict, paginate } from './utils.js';
import { Op } from 'sequelize';

export function registerOrgHandlers(app, prefix) {
    const { Organization, Membership, Location, Plan, AppUser } = app.models;

    // GET /org - Organización actual
    app.get(`${prefix}/org`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const org = await Organization.findByPk(orgId, { include: [{ model: Plan, as: 'plan' }] });
        if (!org) throw notFound('Organización no encontrada');

        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });

        res.json({ organization: org, membership: { role: membership.role, homeLocationId: membership.home_location_id } });
    }));

    // PATCH /org - Actualizar organización (owner/admin)
    app.patch(`${prefix}/org`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'org.update');

        const org = await Organization.findByPk(orgId);
        if (!org) throw notFound('Organización no encontrada');

        const allowed = ['name', 'timezone', 'currency', 'units'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }
        if (req.body.planCode) {
            const plan = await Plan.findByPk(req.body.planCode);
            if (!plan || !plan.active) throw badRequest('Plan inválido');
            updates.plan_code = req.body.planCode;
        }

        const before = org.toJSON();
        await org.update(updates);
        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'org.update', entity: 'organization', entityId: orgId, before, after: org.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ organization: org });
    }));

    // POST /locations - Crear ubicación (admin)
    app.post(`${prefix}/locations`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'location.manage');

        const { name, address, phone, timezone, active = true } = req.body;
        if (!name) throw badRequest('name es obligatorio');

        const location = await Location.create({
            id: generateId(),
            org_id: orgId,
            name,
            address,
            phone,
            timezone,
            active,
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'location.create', entity: 'location', entityId: location.id, after: location.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ location });
    }));

    // GET /locations - Listar ubicaciones
    app.get(`${prefix}/locations`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const { limit, offset } = paginate(req.query);
        const where = { org_id: orgId, deleted_at: null };
        if (req.query.active !== undefined) where.active = req.query.active === 'true';

        const { count, rows } = await Location.findAndCountAll({
            where, limit, offset, order: [['name', 'ASC']],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // PATCH /locations/:id - Actualizar ubicación
    app.patch(`${prefix}/locations/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'location.manage');

        const location = await Location.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!location) throw notFound('Ubicación no encontrada');

        const allowed = ['name', 'address', 'phone', 'timezone', 'active'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }

        const before = location.toJSON();
        await location.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'location.update', entity: 'location', entityId: location.id, before, after: location.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ location });
    }));

    // DELETE /locations/:id - Archivar ubicación (owner)
    app.delete(`${prefix}/locations/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (membership.role !== 'owner') throw forbidden('Solo el owner puede archivar ubicaciones');

        const location = await Location.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!location) throw notFound('Ubicación no encontrada');

        // Verificar que no hay vehículos ni miembros usando esta ubicación
        const vehicleCount = await app.models.Vehicle.count({ where: { home_location_id: location.id, deleted_at: null } });
        const memberCount = await Membership.count({ where: { home_location_id: location.id, deleted_at: null } });
        if (vehicleCount > 0 || memberCount > 0) {
            throw conflict('No se puede archivar: hay vehículos o miembros asignados');
        }

        const before = location.toJSON();
        await location.destroy();

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'location.delete', entity: 'location', entityId: location.id, before,
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ deleted: true, id: location.id });
    }));

    // GET /members - Listar miembros (admin)
    app.get(`${prefix}/members`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'member.read');

        const { limit, offset } = paginate(req.query);
        const where = { org_id: orgId, deleted_at: null };
        if (req.query.status) where.status = req.query.status;

        const { count, rows } = await Membership.findAndCountAll({
            where, limit, offset, order: [['created_at', 'DESC']],
            include: [{ model: AppUser, as: 'user', attributes: ['id', 'email', 'name', 'avatar_url'] }],
        });
        res.json({ items: rows, total: count, limit, offset });
    }));

    // POST /members - Añadir miembro (admin)
    app.post(`${prefix}/members`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'member.manage');

        const { email, role, name, homeLocationId, password } = req.body;
        if (!email || !role) throw badRequest('email y role son obligatorios');

        // Buscar o crear usuario en plataforma
        let platformUser = await AppUser.findOne({ where: { email } });
        if (!platformUser) {
            // En OpenFusionAPI real, esto delegaría a la plataforma
            // Aquí simulamos creando el usuario local
            platformUser = await AppUser.create({
                id: generateId(),
                email,
                name: name || email.split('@')[0],
            });
        }

        // Verificar que no es miembro ya
        const existing = await Membership.findOne({ where: { org_id: orgId, user_id: platformUser.id, deleted_at: null } });
        if (existing) throw conflict('El usuario ya es miembro de esta organización');

        const newMember = await Membership.create({
            id: generateId(),
            org_id: orgId,
            user_id: platformUser.id,
            role,
            home_location_id: homeLocationId || null,
            status: 'active',
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'member.create', entity: 'membership', entityId: newMember.id,
            after: { userId: platformUser.id, role, homeLocationId },
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({ membership: newMember, user: platformUser });
    }));

    // PATCH /members/:id - Actualizar miembro (role, location, status)
    app.patch(`${prefix}/members/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'member.manage');

        const member = await Membership.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!member) throw notFound('Miembro no encontrado');

        // No permitir cambiar owner
        if (member.role === 'owner') throw forbidden('No se puede modificar el owner');

        const allowed = ['role', 'home_location_id', 'status'];
        const updates = {};
        for (const key of allowed) {
            if (req.body[key] !== undefined) updates[key] = req.body[key];
        }

        const before = member.toJSON();
        await member.update(updates);

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'member.update', entity: 'membership', entityId: member.id, before, after: member.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ membership: member });
    }));

    // DELETE /members/:id - Eliminar miembro (admin)
    app.delete(`${prefix}/members/:id`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'member.manage');

        const member = await Membership.findOne({ where: { id: req.params.id, org_id: orgId, deleted_at: null } });
        if (!member) throw notFound('Miembro no encontrado');
        if (member.role === 'owner') throw forbidden('No se puede eliminar el owner');

        const before = member.toJSON();
        await member.destroy();

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'member.delete', entity: 'membership', entityId: member.id, before,
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ deleted: true, id: member.id });
    }));
}
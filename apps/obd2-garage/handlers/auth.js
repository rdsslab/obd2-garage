/**
 * Handlers de autenticación: login, register, me, refresh.
 *
 * OpenFusionAPI maneja la autenticación base (Basic → JWT).
 * Aquí solo resolvemos la membresía activa y devolvemos el token de la app.
 */
import { asyncHandler, resolveOrgId, generateId, nowIso, audit, badRequest } from './utils.js';

export function registerAuthHandlers(app, prefix) {
    const { AppUser, Membership, Organization, Plan, Subscription, UsageCounter } = app.models;

    // POST /auth/login - Login con credenciales (OpenFusionAPI valida, nosotros resolvemos membresía)
    app.post(`${prefix}/auth/login`, asyncHandler(async (req, res) => {
        // OpenFusionAPI ya validó email/password y puso el usuario en req.openfusionapi.user
        const platformUser = req.openfusionapi.user;
        if (!platformUser?.admin?.iduser) {
            return res.status(401).json({ error: 'Credenciales inválidas', code: 'invalid_credentials' });
        }

        const orgId = await resolveOrgId(req, { Membership });
        const membership = await Membership.findOne({
            where: { user_id: platformUser.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
            include: [{ association: 'organization', required: true }],
        });

        // Generar token de la app (JWT propio para compatibilidad con PWA personal)
        // En producción OpenFusionAPI, el token de plataforma ya basta
        const token = platformUser.token || `ofapi_${platformUser.admin.iduser}_${Date.now()}`;

        res.json({
            token,
            user: {
                id: membership.user_id,
                email: platformUser.admin.email,
                name: platformUser.admin.username,
                role: membership.role,
            },
            org: {
                id: membership.org_id,
                name: membership.organization.name,
                slug: membership.organization.slug,
                planCode: membership.organization.plan_code,
            },
            membership: {
                id: membership.id,
                role: membership.role,
                homeLocationId: membership.home_location_id,
            },
        });
    }));

    // POST /auth/register - Registro de nueva organización + owner
    app.post(`${prefix}/auth/register`, asyncHandler(async (req, res) => {
        const { email, password, name, orgName, timezone, currency, units } = req.body;

        if (!email || !password || !orgName) {
            throw badRequest('email, password y orgName son obligatorios');
        }

        // OpenFusionAPI crea el usuario base; nosotros creamos org + membership
        const platformUser = req.openfusionapi.user;
        if (!platformUser?.admin?.iduser) {
            throw unauthorized('Usuario de plataforma no creado');
        }

        const orgId = generateId();
        const slug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 60);

        const plan = await Plan.findByPk('free');
        if (!plan) throw new Error('Plan free no existe');

        await app.sequelize.transaction(async (t) => {
            await Organization.create({
                id: orgId,
                name: orgName,
                slug,
                plan_code: 'free',
                timezone: timezone || 'UTC',
                currency: currency || 'USD',
                units: units || 'metric',
                status: 'active',
            }, { transaction: t });

            await Membership.create({
                id: generateId(),
                org_id: orgId,
                user_id: platformUser.admin.iduser,
                role: 'owner',
                status: 'active',
            }, { transaction: t });

            // Inicializar usage_counter para el mes actual
            const now = new Date();
            const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
            const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
            await UsageCounter.create({
                id: generateId(),
                org_id: orgId,
                period_start: periodStart,
                period_end: periodEnd,
                vehicles: 0,
                users: 1,
                locations: 0,
                storage_bytes: 0,
                emails_sent: 0,
            }, { transaction: t });

            await Subscription.create({
                id: generateId(),
                org_id: orgId,
                plan_code: 'free',
                status: 'active',
                provider: 'local',
                current_period_start: periodStart,
                current_period_end: periodEnd,
            }, { transaction: t });
        });

        const membership = await Membership.findOne({
            where: { user_id: platformUser.admin.iduser, org_id: orgId },
            include: [{ association: 'organization', required: true }],
        });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: platformUser.admin.iduser, role: 'owner',
            action: 'org.create', entity: 'organization', entityId: orgId,
            after: { name: orgName, slug },
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.status(201).json({
            token: platformUser.token,
            user: { id: platformUser.admin.iduser, email: platformUser.admin.email, name: platformUser.admin.username, role: 'owner' },
            org: { id: orgId, name: orgName, slug, planCode: 'free' },
            membership: { id: membership.id, role: 'owner' },
        });
    }));

    // GET /auth/me - Usuario actual + membresía activa
    app.get(`${prefix}/auth/me`, asyncHandler(async (req, res) => {
        const platformUser = req.openfusionapi.user;
        if (!platformUser?.admin?.iduser) {
            throw unauthorized('Sin sesión');
        }

        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: platformUser.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
            include: [
                { association: 'organization', required: true },
                { association: 'homeLocation', required: false },
            ],
        });

        if (!membership) throw forbidden('Sin membresía activa');

        const subscription = await app.models.Subscription.findOne({
            where: { org_id: orgId, status: ['active', 'trial', 'past_due'] },
            order: [['created_at', 'DESC']],
            include: [{ association: 'plan' }],
        });

        res.json({
            user: {
                id: platformUser.admin.iduser,
                email: platformUser.admin.email,
                name: platformUser.admin.username,
            },
            org: membership.organization,
            membership: {
                id: membership.id,
                role: membership.role,
                homeLocationId: membership.home_location_id,
                homeLocation: membership.homeLocation,
                status: membership.status,
            },
            subscription: subscription ? {
                planCode: subscription.plan_code,
                planName: subscription.plan?.name,
                status: subscription.status,
                trialEndsAt: subscription.trial_ends_at,
                currentPeriodEnd: subscription.current_period_end,
            } : null,
        });
    }));

    // POST /auth/refresh - Renovar token (delegado a OpenFusionAPI)
    app.post(`${prefix}/auth/refresh`, asyncHandler(async (req, res) => {
        // OpenFusionAPI maneja refresh; aquí solo confirmamos membresía
        const platformUser = req.openfusionapi.user;
        if (!platformUser?.admin?.iduser) throw unauthorized();

        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await Membership.findOne({
            where: { user_id: platformUser.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!membership) throw forbidden('Membresía inactiva');

        res.json({ ok: true, token: platformUser.token });
    }));
}
/**
 * Handlers de facturación: planes, suscripción, checkout, webhook Stripe, facturas.
 */
import { asyncHandler, resolveOrgId, requireCapability, generateId, nowIso, audit, badRequest, notFound, conflict } from './utils.js';

const PLAN_CODES = ['free', 'starter', 'pro', 'business', 'enterprise'];

export function registerBillingHandlers(app, prefix) {
    const { Plan, Subscription, UsageCounter } = app.models;

    // GET /billing/plans - Planes públicos
    app.get(`${prefix}/billing/plans`, asyncHandler(async (req, res) => {
        const plans = await Plan.findAll({ where: { active: true }, order: [['price_cents', 'ASC']] });
        res.json({
            plans: plans.map(p => ({
                code: p.code,
                name: p.name,
                limits: typeof p.limits_json === 'string' ? JSON.parse(p.limits_json) : p.limits_json,
                priceCents: p.price_cents,
                currency: p.currency,
                active: p.active,
            })),
        });
    }));

    // GET /billing/subscription - Suscripción actual
    app.get(`${prefix}/billing/subscription`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'org.update');

        const sub = await Subscription.findOne({
            where: { org_id: orgId, status: ['active', 'trial', 'past_due'] },
            order: [['created_at', 'DESC']],
            include: [{ model: Plan, as: 'plan' }],
        });
        if (!sub) return res.json({ subscription: null });

        res.json({ subscription: formatSubscription(sub) });
    }));

    // GET /billing/usage - Uso actual
    app.get(`${prefix}/billing/usage`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'org.update');

        const sub = await Subscription.findOne({ where: { org_id: orgId, status: ['active', 'trial', 'past_due'] } });
        if (!sub) return res.json({ usage: null, limits: null });

        const usage = await UsageCounter.findOne({ where: { org_id: orgId } }) || {};
        const limits = typeof sub.plan?.limits_json === 'string' ? JSON.parse(sub.plan.limits_json) : sub.plan?.limits_json || {};

        const resources = ['vehicles', 'users', 'locations', 'storage_bytes', 'emails_sent'];
        const items = resources.map(r => ({
            resource: r,
            current: usage[r] || 0,
            limit: limits[r] ?? null,
            percent: limits[r] ? Math.min(100, Math.round(((usage[r] || 0) / limits[r]) * 100)) : 0,
        }));

        res.json({ usage: items, period: { start: usage.period_start, end: usage.period_end } });
    }));

    // GET /admin/usage - Stats de organización (admin)
    app.get(`${prefix}/admin/usage`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo administradores');

        const stats = await getOrgStats(app, orgId);
        const usage = await UsageCounter.findOne({ where: { org_id: orgId } }) || {};
        const sub = await Subscription.findOne({ where: { org_id: orgId, status: ['active', 'trial', 'past_due'] }, include: [{ model: Plan, as: 'plan' }] });
        const limits = sub?.plan ? (typeof sub.plan.limits_json === 'string' ? JSON.parse(sub.plan.limits_json) : sub.plan.limits_json) : {};

        res.json({ stats, usage, limits, subscription: sub ? formatSubscription(sub) : null });
    }));

    // POST /billing/checkout - Cambio de plan (Stripe o local)
    app.post(`${prefix}/billing/checkout`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'org.update');

        const body = req.body;
        const planCode = body.planCode;
        if (!PLAN_CODES.includes(planCode)) throw badRequest('Plan inválido');
        if (planCode === 'free') throw badRequest('No se puede hacer checkout del plan free');

        const plan = await Plan.findByPk(planCode);
        if (!plan) throw notFound('Plan no encontrado');

        const existing = await Subscription.findOne({ where: { org_id: orgId, status: ['active', 'trial', 'past_due'] } });
        if (existing && existing.plan_code === planCode && existing.status === 'active') {
            return res.json({ alreadyActive: true, subscription: formatSubscription(existing) });
        }

        const stripeKey = process.env.STRIPE_SECRET_KEY;
        if (stripeKey && existing?.provider === 'stripe' && existing.provider_ref) {
            return await stripeCheckout(req, res, existing, plan, stripeKey);
        } else {
            if (!['owner', 'admin'].includes(membership.role)) {
                throw forbidden('Cambio de plan requiere admin (o configurar Stripe)');
            }
            return await localPlanChange(req, res, existing, planCode);
        }
    }));

    // POST /billing/webhook - Webhook Stripe
    app.post(`${prefix}/billing/webhook`, asyncHandler(async (req, res) => {
        const stripeKey = process.env.STRIPE_SECRET_KEY;
        const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
        if (!stripeKey || !webhookSecret) {
            return res.json({ received: true, ignored: true, reason: 'Stripe no configurado' });
        }

        const stripe = (await import('stripe')).default(stripeKey);
        const sig = req.headers['stripe-signature'];
        let event;
        try {
            event = stripe.webhooks.constructEvent(req.rawBody, sig, webhookSecret);
        } catch (err) {
            throw badRequest(`Webhook signature verification failed: ${err.message}`);
        }

        await handleStripeEvent(event, app);
        res.json({ received: true });
    }));

    // GET /billing/invoices - Facturas
    app.get(`${prefix}/billing/invoices`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        requireCapability(membership, 'org.update');
        // En implementación real: consultar Stripe o tabla local
        res.json({ invoices: [] });
    }));

    // POST /billing/subscription/cancel - Cancelar suscripción
    app.post(`${prefix}/billing/subscription/cancel`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo owner/admin');

        const existing = await Subscription.findOne({ where: { org_id: orgId, status: ['active', 'trial', 'past_due'] } });
        if (!existing) throw notFound('Sin suscripción');

        const at = nowIso();
        const updated = await existing.update({ status: 'cancelled', cancel_at_period_end: true, current_period_end: at });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'subscription.cancel', entity: 'subscription', entityId: existing.id,
            before: existing.toJSON(), after: updated.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ subscription: formatSubscription(updated) });
    }));

    // POST /billing/subscription/reactivate - Reactivar
    app.post(`${prefix}/billing/subscription/reactivate`, asyncHandler(async (req, res) => {
        const orgId = await resolveOrgId(req, { Membership: app.models.Membership });
        const membership = await app.models.Membership.findOne({
            where: { user_id: req.openfusionapi.user.admin.iduser, org_id: orgId, status: 'active', deleted_at: null },
        });
        if (!['owner', 'admin'].includes(membership.role)) throw forbidden('Solo owner/admin');

        const existing = await Subscription.findOne({ where: { org_id: orgId, status: 'cancelled' } });
        if (!existing) throw notFound('Sin suscripción cancelada');

        const updated = await existing.update({ status: 'active', cancel_at_period_end: false });

        await audit({ AuditEvent: app.models.AuditEvent }, {
            orgId, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
            action: 'subscription.reactivate', entity: 'subscription', entityId: existing.id,
            before: existing.toJSON(), after: updated.toJSON(),
            ip: req.ip, userAgent: req.get('user-agent'),
        });

        res.json({ subscription: formatSubscription(updated) });
    }));
}

// ============================================================
// Helpers
// ============================================================

function formatSubscription(sub) {
    return {
        id: sub.id,
        planCode: sub.plan_code,
        planName: sub.plan?.name,
        status: sub.status,
        provider: sub.provider,
        trialEndsAt: sub.trial_ends_at,
        currentPeriodStart: sub.current_period_start,
        currentPeriodEnd: sub.current_period_end,
        cancelAtPeriodEnd: !!sub.cancel_at_period_end,
        priceCents: sub.plan?.price_cents,
        currency: sub.plan?.currency,
        limits: sub.plan ? (typeof sub.plan.limits_json === 'string' ? JSON.parse(sub.plan.limits_json) : sub.plan.limits_json) : {},
    };
}

async function localPlanChange(req, res, existing, planCode) {
    const now = new Date();
    const periodStart = now.toISOString().slice(0, 10);
    const periodEnd = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);

    const updated = await existing.update({
        plan_code: planCode,
        status: 'active',
        provider: 'local',
        provider_ref: null,
        current_period_start: periodStart,
        current_period_end: periodEnd,
        trial_ends_at: null,
    });

    await audit({ AuditEvent: app.models.AuditEvent }, {
        orgId: req.openfusionapi.user.admin.iduser, userId: req.openfusionapi.user.admin.iduser, role: membership.role,
        action: 'subscription.change', entity: 'subscription', entityId: existing.id,
        before: existing.toJSON(), after: updated.toJSON(), planCode,
        ip: req.ip, userAgent: req.get('user-agent'),
    });

    res.json({ subscription: formatSubscription(updated) });
}

async function stripeCheckout(req, existing, plan, stripeKey) {
    const stripe = (await import('stripe')).default(stripeKey);
    const customerId = existing.provider_ref;
    if (!customerId) throw badRequest('Falta customer Stripe');

    const priceId = plan.price_cents > 0 ? `price_${plan.code}` : null; // En producción: price_id real de Stripe
    const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${process.env.APP_BASE_URL}/#/settings?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.APP_BASE_URL}/#/settings`,
        metadata: { orgId: req.openfusionapi.user.admin.iduser, planCode: plan.code },
    });
    res.json({ checkoutUrl: session.url, sessionId: session.id });
}

async function handleStripeEvent(event, app) {
    const stripe = (await import('stripe')).default(process.env.STRIPE_SECRET_KEY);
    switch (event.type) {
        case 'checkout.session.completed': {
            const session = event.data.object;
            const orgId = session.metadata?.orgId;
            const planCode = session.metadata?.planCode;
            if (orgId && planCode) {
                const sub = await Subscription.findOne({ where: { org_id: orgId } });
                if (sub) {
                    await sub.update({
                        status: 'active',
                        provider: 'stripe',
                        provider_ref: session.subscription,
                        current_period_start: new Date(session.subscription.current_period_start * 1000).toISOString().slice(0, 10),
                        current_period_end: new Date(session.subscription.current_period_end * 1000).toISOString().slice(0, 10),
                    });
                }
            }
            break;
        }
        case 'customer.subscription.updated':
        case 'customer.subscription.deleted': {
            const subscription = event.data.object;
            const orgId = subscription.metadata?.orgId;
            if (orgId) {
                const status = subscription.status === 'active' ? 'active' : subscription.status === 'past_due' ? 'past_due' : 'cancelled';
                await Subscription.update({ status }, { where: { org_id: orgId } });
            }
            break;
        }
        case 'invoice.payment_failed': {
            const invoice = event.data.object;
            const orgId = invoice.metadata?.orgId;
            if (orgId) await Subscription.update({ status: 'past_due' }, { where: { org_id: orgId } });
            break;
        }
    }
}

async function getOrgStats(app, orgId) {
    const vehicles = await app.models.Vehicle.count({ where: { org_id: orgId, deleted_at: null } });
    const users = await app.models.Membership.count({ where: { org_id: orgId, status: 'active' } });
    const locations = await app.models.Location.count({ where: { org_id: orgId, deleted_at: null } });
    const storage = await app.models.Attachment.sum('size_bytes', { where: { org_id: orgId, deleted_at: null } }) || 0;
    return { vehicles, users, locations, storageBytes: storage };
}
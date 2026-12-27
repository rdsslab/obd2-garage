/**
 * Facturación y planes (docs §8.10): planes públicos, suscripción, uso,
 * checkout (Stripe/local), webhook y facturas.
 *
 * Stripe es opcional: si no hay STRIPE_SECRET_KEY, usa proveedor 'local'
 * (cambio manual de plan por admin). El webhook valida firma si hay clave.
 */
import { uuidv7, ORG_PLANS } from '@obd2/shop-core';
import { forbidden, notFound, badRequest, HttpError } from '../errors.js';
import { transaction } from './db.js';

const PLAN_CODES = ORG_PLANS;

export function registerBillingRoutes(router, { store, db, audit, config }) {
    // ---------------------------------------------------------- planes públicos
    router.add('GET', '/billing/plans', { scope: 'public' }, async () => ({
        plans: (await store.listPlans()).map(p => ({
            code: p.code,
            name: p.name,
            limits: typeof p.limits_json === 'string' ? JSON.parse(p.limits_json) : p.limits_json,
            priceCents: p.price_cents,
            currency: p.currency,
            active: p.active === 1,
        })),
    }));

    // ---------------------------------------------------------- suscripción actual
    router.add('GET', '/billing/subscription', { scope: 'org', capability: 'org.update' }, async (ctx) => {
        const sub = await store.getSubscription(ctx.orgId);
        if (!sub) return { subscription: null };
        return { subscription: formatSub(sub) };
    });

    // ---------------------------------------------------------- uso actual
    router.add('GET', '/billing/usage', { scope: 'org', capability: 'org.update' }, async (ctx) => {
        const sub = await store.getSubscription(ctx.orgId);
        if (!sub) return { usage: null, limits: null };
        const usage = await store.getUsage(ctx.orgId) || {};
        const limits = typeof sub.limits_json === 'string' ? JSON.parse(sub.limits_json) : sub.limits_json;
        const resources = ['vehicles', 'users', 'locations', 'storage_bytes', 'emails_sent'];
        const items = resources.map(r => ({
            resource: r,
            current: usage[r] || 0,
            limit: limits[r] ?? null,
            percent: limits[r] ? Math.min(100, Math.round(((usage[r] || 0) / limits[r]) * 100)) : 0,
        }));
        return { usage: items, period: { start: usage.period_start, end: usage.period_end } };
    });

    // ---------------------------------------------------------- admin: uso org
    router.add('GET', '/admin/usage', { scope: 'org', capability: 'audit.read' }, async (ctx) => {
        const stats = await store.getOrgStats(ctx.orgId);
        const usage = await store.getUsage(ctx.orgId) || {};
        const sub = await store.getSubscription(ctx.orgId);
        const limits = sub ? (typeof sub.limits_json === 'string' ? JSON.parse(sub.limits_json) : sub.limits_json) : {};
        return { stats, usage, limits, subscription: sub ? formatSub(sub) : null };
    });

    // ---------------------------------------------------------- checkout (iniciar pago/cambio plan)
    router.add('POST', '/billing/checkout', { scope: 'org', capability: 'org.update' }, async (ctx) => {
        const body = ctx.body ?? {};
        const planCode = body.planCode;
        if (!PLAN_CODES.includes(planCode)) throw badRequest('Plan inválido', { planCode: PLAN_CODES.join('|') });
        if (planCode === 'free') throw badRequest('No se puede hacer checkout del plan free', { planCode: 'free' });

        const existing = await store.getSubscription(ctx.orgId);
        if (existing && existing.plan_code === planCode && existing.status === 'active') {
            return { alreadyActive: true, subscription: formatSub(existing) };
        }

        const plan = await store.getPlan(planCode);
        if (!plan) throw notFound('Plan no encontrado');

        // Si hay Stripe configurado, crear sesión; si no, cambio local (admin only)
        const stripeKey = config.stripe?.secretKey;
        if (stripeKey && existing?.provider === 'stripe' && existing.provider_ref) {
            return await stripeCheckout(ctx, existing, plan, stripeKey);
        } else {
            // Cambio local: solo admin/owner
            if (!['owner', 'admin'].includes(ctx.role)) {
                throw forbidden('Cambio de plan requiere admin (o configurar Stripe)');
            }
            return await localPlanChange(ctx, existing, planCode);
        }
    });

    // ---------------------------------------------------------- webhook Stripe
    router.add('POST', '/billing/webhook', { scope: 'public' }, async (ctx) => {
        const stripeKey = config.stripe?.secretKey;
        const webhookSecret = config.stripe?.webhookSecret;
        if (!stripeKey || !webhookSecret) {
            return { received: true, ignored: true, reason: 'Stripe no configurado' };
        }
        const stripe = await loadStripe();
        const client = stripe.default(stripeKey);
        const sig = ctx.req.headers['stripe-signature'];
        let event;
        try {
            event = client.webhooks.constructEvent(ctx.rawBody, sig, webhookSecret);
        } catch (err) {
            throw badRequest(`Webhook signature verification failed: ${err.message}`);
        }
        await handleStripeEvent(event, store, db, audit, config);
        return { received: true };
    });

    // ---------------------------------------------------------- facturas (placeholder)
    router.add('GET', '/billing/invoices', { scope: 'org', capability: 'org.update' }, (ctx) => {
        // En implementación real: consultar Stripe o tabla local de invoices.
        return { invoices: [] };
    });

    // ---------------------------------------------------------- cancelar suscripción
    router.add('POST', '/billing/subscription/cancel', { scope: 'org', capability: 'org.update' }, async (ctx) => {
        const existing = await store.getSubscription(ctx.orgId);
        if (!existing) throw notFound('Sin suscripción');
        if (!['owner', 'admin'].includes(ctx.role)) throw forbidden('Solo owner/admin');
        const at = new Date().toISOString();
        const updated = await store.updateSubscription(ctx.orgId, { status: 'cancelled', cancelAtPeriodEnd: 1, currentPeriodEnd: at });
        await audit(ctx, 'subscription.cancel', 'subscription', existing.id, { before: existing, after: updated });
        return { subscription: formatSub(updated) };
    });

    // ---------------------------------------------------------- reactivar
    router.add('POST', '/billing/subscription/reactivate', { scope: 'org', capability: 'org.update' }, async (ctx) => {
        const existing = await store.getSubscription(ctx.orgId);
        if (!existing) throw notFound('Sin suscripción');
        if (!['owner', 'admin'].includes(ctx.role)) throw forbidden('Solo owner/admin');
        const updated = await store.updateSubscription(ctx.orgId, { status: 'active', cancelAtPeriodEnd: 0 });
        await audit(ctx, 'subscription.reactivate', 'subscription', existing.id, { before: existing, after: updated });
        return { subscription: formatSub(updated) };
    });
}

function formatSub(sub) {
    return {
        id: sub.id,
        planCode: sub.plan_code,
        planName: sub.plan_name,
        status: sub.status,
        provider: sub.provider,
        trialEndsAt: sub.trial_ends_at,
        currentPeriodStart: sub.current_period_start,
        currentPeriodEnd: sub.current_period_end,
        cancelAtPeriodEnd: !!sub.cancel_at_period_end,
        priceCents: sub.price_cents,
        currency: sub.currency,
        limits: typeof sub.limits_json === 'string' ? JSON.parse(sub.limits_json) : sub.limits_json,
    };
}

async function localPlanChange(ctx, existing, planCode) {
    const now = new Date().toISOString();
    const periodStart = now.slice(0, 10);
    const periodEnd = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const updated = await store.updateSubscription(ctx.orgId, {
        plan_code: planCode,
        status: 'active',
        provider: 'local',
        provider_ref: null,
        current_period_start: periodStart,
        current_period_end: periodEnd,
        trial_ends_at: null,
    });
    await audit(ctx, 'subscription.change', 'subscription', existing.id, { before: existing, after: updated, planCode });
    return { subscription: formatSub(updated) };
}

/**
 * Módulo de Stripe. El sandbox de OpenFusionAPI NO lo inyecta, así que en la
 * plataforma se devuelve un error claro 501 en lugar de romper el endpoint.
 * El especificador es computed para que el bundler no lo resuelve estáticamente.
 */
async function loadStripe() {
    const injected = typeof stripe !== 'undefined' ? stripe : globalThis.stripe;
    if (injected) return injected.default ?? injected;
    const name = 'stripe';
    try {
        const module = await import(name);
        return module.default ?? module;
    } catch {
        throw new HttpError(501, 'STRIPE_UNAVAILABLE',
            'Stripe no está disponible en el runtime de OpenFusionAPI');
    }
}

async function stripeCheckout(ctx, existing, plan, stripeKey) {
    const stripe = await loadStripe();
    const customerId = existing.provider_ref; // asumimos que es customer id
    if (!customerId) throw badRequest('Falta customer Stripe', { providerRef: 'requerido' });
    const priceId = plan.price_cents > 0 ? `price_${plan.code}` : null; // en producción: price_id real
    const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${config.appBaseUrl ?? ''}/#/settings?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${config.appBaseUrl ?? ''}/#/settings`,
        metadata: { orgId: ctx.orgId, planCode: plan.code },
    });
    return { checkoutUrl: session.url, sessionId: session.id };
}

async function handleStripeEvent(event, store, db, audit, config) {
    const stripe = await loadStripe();
    switch (event.type) {
        case 'checkout.session.completed': {
            const session = event.data.object;
            const orgId = session.metadata?.orgId;
            const planCode = session.metadata?.planCode;
            if (orgId && planCode) {
                const sub = await store.getSubscription(orgId);
                if (sub) {
                    await store.updateSubscription(orgId, {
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
                await store.updateSubscription(orgId, { status });
            }
            break;
        }
        case 'invoice.payment_failed': {
            const invoice = event.data.object;
            const orgId = invoice.metadata?.orgId;
            if (orgId) await store.updateSubscription(orgId, { status: 'past_due' });
            break;
        }
    }
}
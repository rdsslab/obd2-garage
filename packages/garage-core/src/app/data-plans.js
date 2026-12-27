/**
 * Planes, suscripciones y contadores de uso (docs §4.9, §8.10).
 *
 * Provee: catálogo de planes, gestión de suscripción, contadores mensuales,
 * y comprobación de límites antes de crear recursos.
 */
import { nowIso } from './db.js';
import { mapRow, buildAssignments } from '../data-utils.js';

export function withPlans(store, db) {
    // ---------------------------------------------------------------- Planes

    store.listPlans = async () =>
        (await db.prepare(`SELECT * FROM plan WHERE active = 1 ORDER BY price_cents ASC`).all()).map(mapRow);

    store.getPlan = async (code) => mapRow(await db.prepare(`SELECT * FROM plan WHERE code = ?`).get(String(code)));

    // ---------------------------------------------------------------- Suscripción

    store.getSubscription = async (orgId) => mapRow(await db.prepare(
        `SELECT s.*, p.limits_json, p.name AS plan_name, p.price_cents, p.currency
         FROM subscription s
         JOIN plan p ON p.code = s.plan_code
         WHERE s.org_id = ? ORDER BY s.created_at DESC LIMIT 1`
    ).get(String(orgId)));

    store.createSubscription = async ({ id, orgId, planCode, status = 'trial', provider = 'local', providerRef = null }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO subscription
            (id, org_id, plan_code, status, provider, provider_ref,
             trial_ends_at, current_period_start, current_period_end,
             cancel_at_period_end, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
            .run(String(id), String(orgId), String(planCode), String(status), String(provider), providerRef,
                null, null, null, at, at);
        return await store.getSubscription(orgId);
    };

    store.updateSubscription = async (orgId, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values, { booleans: ['cancelAtPeriodEnd'] });
        if (!assignments.length) return await store.getSubscription(orgId);
        values.push(String(orgId));
        await db.prepare(`UPDATE subscription SET ${assignments.join(', ')}, updated_at = ? WHERE org_id = ?`).run(nowIso(), ...values);
        return await store.getSubscription(orgId);
    };

    // ---------------------------------------------------------------- Uso mensual

    /** Calcula el período mensual actual (YYYY-MM-01 a YYYY-MM-31). */
    function currentPeriod() {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        return {
            start: start.toISOString().slice(0, 10),
            end: end.toISOString().slice(0, 10),
        };
    }

    store.getOrCreateUsage = async (orgId) => {
        const { start, end } = currentPeriod();
        let row = await db.prepare(`SELECT * FROM usage_counter WHERE org_id = ? AND period_start = ?`).get(String(orgId), start);
        if (!row) {
            const at = nowIso();
            await db.prepare(`INSERT INTO usage_counter (id, org_id, period_start, period_end, vehicles, users, locations, storage_bytes, emails_sent, updated_at)
                VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, ?)`).run(crypto.randomUUID(), String(orgId), start, end, at);
            row = { id: crypto.randomUUID(), org_id: orgId, period_start: start, period_end: end, vehicles: 0, users: 0, locations: 0, storage_bytes: 0, emails_sent: 0, updated_at: at };
        }
        return mapRow(row);
    };

    store.incrementUsage = async (orgId, field, delta = 1) => {
        const { start } = currentPeriod();
        const allowed = ['vehicles', 'users', 'locations', 'storage_bytes', 'emails_sent'];
        if (!allowed.includes(field)) return;
        await db.prepare(`UPDATE usage_counter SET ${field} = ${field} + ?, updated_at = ? WHERE org_id = ? AND period_start = ?`).run(delta, nowIso(), String(orgId), start);
    };

    store.decrementUsage = async (orgId, field, delta = 1) => await store.incrementUsage(orgId, field, -delta);

    store.getUsage = async (orgId) => {
        const { start } = currentPeriod();
        return mapRow(await db.prepare(`SELECT * FROM usage_counter WHERE org_id = ? AND period_start = ?`).get(String(orgId), start));
    };

    // ---------------------------------------------------------------- Límites

    /** Devuelve { ok: true } o { ok: false, reason, limit, current }. */
    store.checkLimit = async (orgId, resource) => {
        const sub = await store.getSubscription(orgId);
        if (!sub) return { ok: false, reason: 'sin_suscripcion', limit: 0, current: 0 };
        const limits = typeof sub.limits_json === 'string' ? JSON.parse(sub.limits_json) : sub.limits_json;
        const limit = limits[resource];
        if (limit == null) return { ok: true, reason: 'sin_límite', limit: null, current: 0 };
        const usage = await store.getUsage(orgId);
        const current = usage ? usage[resource] : 0;
        return { ok: current < limit, limit, current, reason: current >= limit ? 'límite_alcanzado' : 'ok' };
    };

    /** Uso porcentual (0-100) para UI. */
    store.getUsagePercent = async (orgId, resource) => {
        const sub = await store.getSubscription(orgId);
        if (!sub) return 0;
        const limits = typeof sub.limits_json === 'string' ? JSON.parse(sub.limits_json) : sub.limits_json;
        const limit = limits[resource];
        if (!limit) return 0;
        const usage = await store.getUsage(orgId);
        const current = usage ? usage[resource] : 0;
        return Math.min(100, Math.round((current / limit) * 100));
    };

    // ---------------------------------------------------------------- Stats admin

    store.getOrgStats = async (orgId) => {
        const vehicles = (await db.prepare(`SELECT COUNT(*) AS n FROM vehicle WHERE org_id = ? AND deleted_at IS NULL`).get(String(orgId))).n;
        const users = (await db.prepare(`SELECT COUNT(*) AS n FROM membership WHERE org_id = ? AND status = 'active'`).get(String(orgId))).n;
        const locations = (await db.prepare(`SELECT COUNT(*) AS n FROM location WHERE org_id = ? AND deleted_at IS NULL`).get(String(orgId))).n;
        // storage: sum of attachment.size_bytes
        const storage = (await db.prepare(`SELECT COALESCE(SUM(size_bytes), 0) AS n FROM attachment WHERE org_id = ? AND deleted_at IS NULL`).get(String(orgId))).n;
        return { vehicles, users, locations, storageBytes: Number(storage) };
    };
}
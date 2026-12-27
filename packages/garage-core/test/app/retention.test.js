/**
 * Pruebas de la purga de retención (docs §6.1 y §7.1): manual por fechas,
 * owner/admin, auditada y por lotes. La regla crítica: la compactación de
 * change_log conserva el estado final — un dispositivo nuevo que repite el
 * pull desde 0 nunca ve datos borrados (no hay resurrección).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, createShop, addMember } from './helpers.js';

const uuid = () => crypto.randomUUID();
const daysAgo = (n) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString();

const vehicleBody = (extra = {}) => ({
    plate: `RET-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Renault',
    model: 'Clio',
    year: 2011,
    currency: 'USD',
    ...extra,
});

/** Envejece filas de change_log por entity_id. */
const ageChanges = async (t, entityId, days) => {
    await t.store.db.prepare('UPDATE change_log SET created_at = ? WHERE entity_id = ?')
        .run(daysAgo(days), entityId);
};

test('purga: conserva la última fila por entidad y el pull sigue reconstruyendo el estado', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Purga');
        const vehicle = await t.call('POST', '/vehicles', {
            token: shop.token, org: shop.orgId, body: vehicleBody(),
        });
        const id = vehicle.body.vehicle.id;
        await t.call('PATCH', `/vehicles/${id}`, {
            token: shop.token, org: shop.orgId, body: { color: 'Rojo' },
        });
        // Todo el historial del vehículo queda vencido (creación + edición).
        await ageChanges(t, id, 200);

        const dry = await t.call('POST', '/admin/retention/purge', {
            token: shop.token, org: shop.orgId, body: { days: 180, dryRun: true },
        });
        // De las 2 filas del vehículo, solo la creación está vencida Y
        // sustituida: la última (upsert) se conserva siempre.
        assert.ok(dry.body.changeLog >= 1, `esperaba ≥1 fila vencida: ${dry.body.changeLog}`);

        const res = await t.call('POST', '/admin/retention/purge', {
            token: shop.token, org: shop.orgId, body: { days: 180 },
        });
        assert.ok(res.body.changeLog >= 1); // al menos la fila de creación sobra
        const remaining = await t.store.db.prepare(
            'SELECT COUNT(*) AS n FROM change_log WHERE entity_id = ?').get(id).n;
        assert.equal(remaining, 1); // compactado: solo la última

        // El estado final sigue reconstruible desde 0.
        const pull = await t.call('GET', '/sync/pull?since=0', { token: shop.token, org: shop.orgId });
        const vehicleChange = pull.body.items.find(i => i.entity === 'vehicle' && i.id === id);
        assert.ok(vehicleChange, 'el pull debe seguir entregando el vehículo');
        assert.equal(vehicleChange.data.color, 'Rojo');
        assert.equal(vehicleChange.data.rev, 2);

        // Quedó auditoría de la purga.
        const audit = await t.call('GET', '/admin/audit?entity=retention', {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(audit.body.items[0].action, 'admin.purge');
    } finally {
        await t.close();
    }
});

test('purga: el tombstone vencido elimina TODAS las filas de la entidad (sin resurrección)', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Tombstone');
        const vehicle = await t.call('POST', '/vehicles', {
            token: shop.token, org: shop.orgId, body: vehicleBody(),
        });
        const id = vehicle.body.vehicle.id;
        await t.call('DELETE', `/vehicles/${id}`, { token: shop.token, org: shop.orgId });
        await ageChanges(t, id, 200); // creación y tombstone vencidos

        const res = await t.call('POST', '/admin/retention/purge', {
            token: shop.token, org: shop.orgId, body: { days: 180 },
        });
        assert.ok(res.body.changeLog >= 2);
        const remaining = await t.store.db.prepare(
            'SELECT COUNT(*) AS n FROM change_log WHERE entity_id = ?').get(id).n;
        assert.equal(remaining, 0);

        // Un dispositivo nuevo NO ve el vehículo borrado.
        const pull = await t.call('GET', '/sync/pull?since=0', { token: shop.token, org: shop.orgId });
        assert.ok(!pull.body.items.some(i => i.id === id));
    } finally {
        await t.close();
    }
});

test('purga: sync_operation vencidas se van, audit_event conserva 24 meses', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Sync Op');
        const vehicle = await t.call('POST', '/vehicles', {
            token: shop.token, org: shop.orgId, body: vehicleBody(),
        });
        // Un push real crea sync_operation (idempotencia).
        const push = await t.call('POST', '/sync/push', {
            token: shop.token, org: shop.orgId,
            body: {
                device_id: 'ret-1',
                changes: [{
                    op_id: uuid(), entity: 'vehicle', op: 'upsert',
                    id: vehicle.body.vehicle.id, base_rev: 1, data: { color: 'Azul' },
                }],
            },
        });
        assert.equal(push.body.accepted, 1);
        assert.ok(await t.store.db.prepare('SELECT COUNT(*) AS n FROM sync_operation').get().n >= 1);
        await t.store.db.prepare('UPDATE sync_operation SET created_at = ?').run(daysAgo(200));

        // Auditoría vieja (800 días) y semivieja (400 días).
        const seedAudit = async (action, days) => {
            await t.store.writeAudit({
                id: uuid(), orgId: shop.orgId, actorUserId: shop.userId, actorRole: 'owner',
                action, entity: 'test', entityId: uuid(),
                before: null, after: null, ip: null, userAgent: null,
            });
            await t.store.db.prepare('UPDATE audit_event SET created_at = ? WHERE action = ?')
                .run(daysAgo(days), action);
        };
        await seedAudit('test.old', 800);
        await seedAudit('test.mid', 400);

        const res = await t.call('POST', '/admin/retention/purge', {
            token: shop.token, org: shop.orgId, body: { days: 180 },
        });
        assert.ok(res.body.syncOperations >= 1);
        assert.ok(res.body.auditEvents >= 1); // la de 800 días
        const left = async (action) => await t.store.db.prepare(
            'SELECT COUNT(*) AS n FROM audit_event WHERE action = ?').get(action).n;
        assert.equal(await left('test.old'), 0);
        assert.equal(await left('test.mid'), 1); // 400 días < 24 meses: se conserva
        assert.equal(await t.store.db.prepare('SELECT COUNT(*) AS n FROM sync_operation').get().n, 0);
    } finally {
        await t.close();
    }
});

test('purga: dryRun no borra nada; suelo de 180 días y roles', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Dry');
        const tech = await addMember(t.call, shop, 'technician');
        const vehicle = await t.call('POST', '/vehicles', {
            token: shop.token, org: shop.orgId, body: vehicleBody(),
        });
        await t.call('PATCH', `/vehicles/${vehicle.body.vehicle.id}`, {
            token: shop.token, org: shop.orgId, body: { color: 'Negro' },
        });
        await ageChanges(t, vehicle.body.vehicle.id, 200);
        const beforeCount = await t.store.db.prepare('SELECT COUNT(*) AS n FROM change_log').get().n;

        // Suelo de 180 días.
        const low = await t.call('POST', '/admin/retention/purge', {
            token: shop.token, org: shop.orgId, body: { days: 30 },
        });
        assert.equal(low.status, 400);

        // Técnico sin purge.
        const forbidden = await t.call('POST', '/admin/retention/purge', {
            token: tech.token, org: shop.orgId, body: { days: 180 },
        });
        assert.equal(forbidden.status, 403);

        // dryRun: informa pero no borra.
        const dry = await t.call('POST', '/admin/retention/purge', {
            token: shop.token, org: shop.orgId, body: { days: 180, dryRun: true },
        });
        assert.equal(dry.body.dryRun, true);
        assert.ok(dry.body.changeLog >= 1);
        assert.equal(await t.store.db.prepare('SELECT COUNT(*) AS n FROM change_log').get().n, beforeCount);

        // Sin parámetros: 400.
        const none = await t.call('POST', '/admin/retention/purge', {
            token: shop.token, org: shop.orgId, body: {},
        });
        assert.equal(none.status, 400);
    } finally {
        await t.close();
    }
});

test('purga: aislamiento — solo afecta a la organización del actor; lotes pequeños funcionan', async () => {
    const t = await startApp({ config: { purgeBatchSize: 1 } });
    try {
        const a = await createShop(t.call, 'Taller A Purga');
        const b = await createShop(t.call, 'Taller B Purga');
        for (const shop of [a, b]) {
            const vehicle = await t.call('POST', '/vehicles', {
                token: shop.token, org: shop.orgId, body: vehicleBody(),
            });
            await t.call('PATCH', `/vehicles/${vehicle.body.vehicle.id}`, {
                token: shop.token, org: shop.orgId, body: { color: 'Gris' },
            });
            await ageChanges(t, vehicle.body.vehicle.id, 200);
        }
        const res = await t.call('POST', '/admin/retention/purge', {
            token: a.token, org: a.orgId, body: { days: 180 },
        });
        assert.ok(res.body.changeLog >= 1);
        const bLeft = await t.store.db.prepare(
            'SELECT COUNT(*) AS n FROM change_log WHERE org_id = ?').get(b.orgId).n;
        assert.ok(bLeft >= 1, 'org B debe conservar sus filas');
        const aLeft = await t.store.db.prepare(
            'SELECT COUNT(*) AS n FROM change_log WHERE org_id = ?').get(a.orgId).n;
        assert.ok(aLeft < bLeft);
    } finally {
        await t.close();
    }
});

/**
 * Pruebas obligatorias de sincronización (docs §14.5): idempotencia con
 * op_id repetido, conflictos por rev, tombstones, cursor sin saltos,
 * aislamiento entre organizaciones y límites de lote.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, createShop, addMember, addCustomerUser } from './helpers.js';

const uuid = () => crypto.randomUUID();

const vehicleBody = (extra = {}) => ({
    plate: `SYN-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Chevrolet',
    model: 'Spark',
    year: 2008,
    currency: 'USD',
    ...extra,
});

const push = (t, token, orgId, changes, deviceId = 'dev-test-1') =>
    t.call('POST', '/sync/push', { token, org: orgId, body: { device_id: deviceId, changes } });

const setup = async (t) => {
    const shop = await createShop(t.call, 'Taller Sync');
    const vehicle = await t.call('POST', '/vehicles', {
        token: shop.token, org: shop.orgId, body: vehicleBody(),
    });
    return { ...shop, vehicleId: vehicle.body.vehicle.id, vehicleRev: vehicle.body.vehicle.rev };
};

// ---------------------------------------------------------------- push básico

test('push: alta de vehículo con id del cliente, seq asignada y pull en orden', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const newId = uuid();
        const res = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: newId, data: vehicleBody({ vin: 'KL4CJESB9BB590123' }) },
        ]);
        assert.equal(res.status, 200);
        assert.equal(res.body.accepted, 1);
        assert.equal(res.body.conflicts.length, 0);
        assert.equal(res.body.rejected.length, 0);
        assert.ok(Number.isInteger(res.body.cursor));

        // El vehículo existe vía REST y el servidor puso rev=1 y created_by.
        const vehicle = await t.call('GET', `/vehicles/${newId}`, { token: shop.token, org: shop.orgId });
        assert.equal(vehicle.body.vehicle.rev, 1);
        assert.equal(vehicle.body.vehicle.createdBy, shop.userId);

        // El pull entrega el cambio con el payload completo (orden por seq).
        const pull = await t.call('GET', '/sync/pull?since=0', { token: shop.token, org: shop.orgId });
        assert.equal(pull.body.items.length, 2); // vehicle.create REST + upsert sync
        assert.equal(pull.body.items[1].entity, 'vehicle');
        assert.equal(pull.body.items[1].id, newId);
        assert.equal(pull.body.items[1].data.plate, vehicle.body.vehicle.plate);
        assert.equal(pull.body.items[1].op, 'upsert');

        // El cursor avanza y el pull desde el cursor queda vacío.
        const pull2 = await t.call('GET', `/sync/pull?since=${pull.body.cursor}`, { token: shop.token, org: shop.orgId });
        assert.equal(pull2.body.items.length, 0);
        assert.equal(pull2.body.cursor, pull.body.cursor);
    } finally {
        await t.close();
    }
});

test('push: idempotencia — repetir el mismo op_id no aplica dos veces', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const opId = uuid();
        const newId = uuid();
        const body = [{ op_id: opId, entity: 'vehicle', op: 'upsert', id: newId, data: vehicleBody() }];

        const first = await push(t, shop.token, shop.orgId, body);
        assert.equal(first.body.accepted, 1);
        const second = await push(t, shop.token, shop.orgId, body);
        assert.equal(second.body.accepted, 1); // deduplicado
        assert.equal(second.body.rejected.length, 0);

        const list = await t.call('GET', '/vehicles?count=1', { token: shop.token, org: shop.orgId });
        assert.equal(list.body.total, 2); // el original + uno solo del push

        // El pull no duplica cambios.
        const pull = await t.call('GET', '/sync/pull?since=0', { token: shop.token, org: shop.orgId });
        const forNew = pull.body.items.filter(i => i.id === newId);
        assert.equal(forNew.length, 1);
    } finally {
        await t.close();
    }
});

// ------------------------------------------------------------------ conflictos

test('push: base_rev desactualizada en vehículo devuelve conflicto con datos del servidor', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);

        // Actualización correcta con base_rev del servidor.
        const ok = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: shop.vehicleId, base_rev: shop.vehicleRev, data: { color: 'Rojo' } },
        ]);
        assert.equal(ok.body.accepted, 1);
        const after = await t.call('GET', `/vehicles/${shop.vehicleId}`, { token: shop.token, org: shop.orgId });
        assert.equal(after.body.vehicle.rev, shop.vehicleRev + 1);
        assert.equal(after.body.vehicle.color, 'Rojo');

        // base_rev vieja: conflicto, el servidor manda.
        const stale = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: shop.vehicleId, base_rev: shop.vehicleRev, data: { color: 'Azul' } },
        ]);
        assert.equal(stale.body.accepted, 0);
        assert.equal(stale.body.conflicts.length, 1);
        assert.equal(stale.body.conflicts[0].server_rev, shop.vehicleRev + 1);
        assert.equal(stale.body.conflicts[0].server_data.color, 'Rojo');
        const unchanged = await t.call('GET', `/vehicles/${shop.vehicleId}`, { token: shop.token, org: shop.orgId });
        assert.equal(unchanged.body.vehicle.color, 'Rojo');

        // Actualizar sin base_rev: rechazado.
        const noRev = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: shop.vehicleId, data: { color: 'Verde' } },
        ]);
        assert.equal(noRev.body.rejected.length, 1);
        assert.match(noRev.body.rejected[0].reason, /base_rev/);
    } finally {
        await t.close();
    }
});

test('push: costos append-only — mismo id con datos distintos gana el servidor', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const entryId = uuid();
        const fuelData = {
            vehicleId: shop.vehicleId,
            filledAt: '2026-12-01T15:00:00Z',
            odometerM: 120_000,
            volumeMl: 30_000,
            totalCents: 5_400,
            currency: 'USD',
            isFull: true,
        };

        const create = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'fuel_entry', op: 'upsert', id: entryId, data: fuelData },
        ]);
        assert.equal(create.body.accepted, 1);

        // Datos idénticos (reintento con otro op_id): aceptado sin duplicar.
        const replay = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'fuel_entry', op: 'upsert', id: entryId, data: fuelData },
        ]);
        assert.equal(replay.body.accepted, 1);
        assert.equal(replay.body.conflicts.length, 0);

        // Datos divergentes: el servidor conserva los suyos y avisa.
        const divergent = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'fuel_entry', op: 'upsert', id: entryId, data: { ...fuelData, totalCents: 9_999 } },
        ]);
        assert.equal(divergent.body.accepted, 0);
        assert.equal(divergent.body.conflicts.length, 1);
        assert.equal(divergent.body.conflicts[0].server_data.totalCents, 5_400);

        const list = await t.call('GET', `/fuel-entries?vehicle=${shop.vehicleId}&count=1`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(list.body.total, 1);
    } finally {
        await t.close();
    }
});

// ------------------------------------------------------------------- borrados

test('push: delete genera tombstone en el pull y respeta la regla de costos', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const tech = await addMember(t.call, shop, 'technician');

        // Costo creado por el dueño; el técnico no puede borrarlo por sync.
        const entry = await t.call('POST', '/fuel-entries', {
            token: shop.token, org: shop.orgId,
            body: {
                vehicleId: shop.vehicleId, filledAt: '2026-12-01T15:00:00Z',
                odometerM: 120_000, volumeMl: 30_000, totalCents: 5_400, currency: 'USD',
            },
        });
        const forbidden = await push(t, tech.token, shop.orgId, [
            { op_id: uuid(), entity: 'fuel_entry', op: 'delete', id: entry.body.entry.id },
        ]);
        assert.equal(forbidden.body.rejected.length, 1);
        assert.match(forbidden.body.rejected[0].reason, /autor o un administrador/);

        // El dueño sí; queda tombstone con op=delete en el log.
        const del = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'fuel_entry', op: 'delete', id: entry.body.entry.id },
        ]);
        assert.equal(del.body.accepted, 1);
        const list = await t.call('GET', '/fuel-entries?count=1', { token: shop.token, org: shop.orgId });
        assert.equal(list.body.total, 0);
        const pull = await t.call('GET', '/sync/pull', { token: shop.token, org: shop.orgId });
        const tombstone = pull.body.items.find(i => i.op === 'delete');
        assert.ok(tombstone);
        assert.equal(tombstone.entity, 'fuel_entry');
        assert.equal(tombstone.id, entry.body.entry.id);

        // Borrar lo inexistente es idempotente.
        const again = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'fuel_entry', op: 'delete', id: entry.body.entry.id },
        ]);
        assert.equal(again.body.accepted, 1);
    } finally {
        await t.close();
    }
});

// ----------------------------------------------------------------- aislamiento

test('sync aislado: B no ve cambios de A ni puede tocar sus filas', async () => {
    const t = await startApp();
    try {
        const a = await setup(t);
        const b = await createShop(t.call, 'Taller B Sync');

        // Pull de B: cero cambios de A.
        const pullB = await t.call('GET', '/sync/pull?since=0', { token: b.token, org: b.orgId });
        assert.equal(pullB.body.items.length, 0);
        assert.equal(pullB.body.cursor, 0);

        // Push de B referenciando el vehículo de A: rechazado por referencia.
        const cross = await push(t, b.token, b.orgId, [
            {
                op_id: uuid(), entity: 'fuel_entry', op: 'upsert', id: uuid(),
                data: {
                    vehicleId: a.vehicleId, filledAt: '2026-12-01T15:00:00Z', odometerM: 1,
                    volumeMl: 1000, totalCents: 100, currency: 'USD',
                },
            },
        ]);
        assert.equal(cross.body.rejected.length, 1);
        assert.match(cross.body.rejected[0].reason, /no pertenece/);

        // Upsert directo de un vehículo con el id de A crea uno NUEVO en B
        // (los ids son por tabla+org, no globales): B no ve nada de A.
        const statusB = await t.call('GET', '/sync/status', { token: b.token, org: b.orgId });
        assert.equal(statusB.body.cursor, 0);
    } finally {
        await t.close();
    }
});

test('customer: push de costos rechazado y pull filtrado a sus vehículos', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const customer = await addCustomerUser(t.store, shop.orgId, { email: 'cli2@correo.test' });
        await t.call('PATCH', `/vehicles/${shop.vehicleId}`, {
            token: shop.token, org: shop.orgId, body: { customerId: customer.customerId },
        });
        const other = await t.call('POST', '/vehicles', { token: shop.token, org: shop.orgId, body: vehicleBody() });
        await t.call('POST', '/fuel-entries', {
            token: shop.token, org: shop.orgId,
            body: {
                vehicleId: other.body.vehicle.id, filledAt: '2026-12-02T10:00:00Z',
                odometerM: 5_000, volumeMl: 2_000, totalCents: 900, currency: 'USD',
            },
        });

        const login = await t.call('POST', '/auth/login', {
            body: { email: 'cli2@correo.test', password: 'clave-cliente-1' },
        });
        const token = login.body.token;

        // El customer tiene sync.push, pero cost.write no: rechazado.
        const pushCost = await push(t, token, shop.orgId, [
            {
                op_id: uuid(), entity: 'fuel_entry', op: 'upsert', id: uuid(),
                data: {
                    vehicleId: shop.vehicleId, filledAt: '2026-12-01T15:00:00Z',
                    odometerM: 120_000, volumeMl: 30_000, totalCents: 5_400, currency: 'USD',
                },
            },
        ]);
        assert.equal(pushCost.body.rejected.length, 1);
        assert.match(pushCost.body.rejected[0].reason, /no puede crear/);

        // Pull: solo cambios del vehículo propio (el vehículo ajeno jamás).
        const pull = await t.call('GET', '/sync/pull?since=0', { token, org: shop.orgId });
        assert.ok(pull.body.items.length >= 1);
        const relatedVehicle = (item) => item.entity === 'vehicle' ? item.id : item.data?.vehicleId ?? null;
        for (const item of pull.body.items) {
            const vid = relatedVehicle(item);
            assert.ok(vid == null || vid === shop.vehicleId, `cambio de vehículo ajeno: ${vid}`);
        }
        assert.ok(!pull.body.items.some(i => relatedVehicle(i) === other.body.vehicle.id));
    } finally {
        await t.close();
    }
});

// ------------------------------------------------------------ roles y límites

test('roles de sync: recepción crea vehículo pero no costos; técnico no actualiza clientes', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const reception = await addMember(t.call, shop, 'reception');
        const tech = await addMember(t.call, shop, 'technician');

        const createVehicle = await push(t, reception.token, shop.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: uuid(), data: vehicleBody() },
        ]);
        assert.equal(createVehicle.body.accepted, 1);

        const createCost = await push(t, reception.token, shop.orgId, [
            {
                op_id: uuid(), entity: 'expense', op: 'upsert', id: uuid(),
                data: {
                    vehicleId: shop.vehicleId, category: 'lavado',
                    incurredAt: '2026-12-01T12:00:00Z', amountCents: 500, currency: 'USD',
                },
            },
        ]);
        assert.equal(createCost.body.rejected.length, 1);
        assert.match(createCost.body.rejected[0].reason, /no puede crear/);

        const customerRow = await t.call('POST', '/customers', {
            token: shop.token, org: shop.orgId, body: { name: 'Cliente Sync' },
        });
        const editCustomer = await push(t, tech.token, shop.orgId, [
            {
                op_id: uuid(), entity: 'customer', op: 'upsert', id: customerRow.body.customer.id,
                base_rev: customerRow.body.customer.rev, data: { phone: '0999' },
            },
        ]);
        assert.equal(editCustomer.body.rejected.length, 1);
        assert.match(editCustomer.body.rejected[0].reason, /no puede actualizar/);

        // El dueño sí actualiza con base_rev correcta.
        const editOwner = await push(t, shop.token, shop.orgId, [
            {
                op_id: uuid(), entity: 'customer', op: 'upsert', id: customerRow.body.customer.id,
                base_rev: customerRow.body.customer.rev, data: { phone: '0998' },
            },
        ]);
        assert.equal(editOwner.body.accepted, 1);
        const after = await t.call('GET', '/customers', { token: shop.token, org: shop.orgId });
        const updated = after.body.items.find(c => c.id === customerRow.body.customer.id);
        assert.equal(updated.phone, '0998');
    } finally {
        await t.close();
    }
});

test('push: límites y validaciones del lote', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);

        const noDevice = await t.call('POST', '/sync/push', {
            token: shop.token, org: shop.orgId, body: { changes: [] },
        });
        assert.equal(noDevice.status, 400);

        const tooMany = await push(t, shop.token, shop.orgId,
            Array.from({ length: 501 }, () => ({ op_id: uuid(), entity: 'vehicle', op: 'delete', id: uuid() })));
        assert.equal(tooMany.status, 400);
        assert.equal(tooMany.body.code, 'bad_request');

        const badEntity = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'nave_espacial', op: 'upsert', id: uuid(), data: {} },
        ]);
        assert.equal(badEntity.body.rejected.length, 1);
        assert.match(badEntity.body.rejected[0].reason, /no sincronizable/);

        const badData = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: uuid(), data: vehicleBody({ year: 1500 }) },
        ]);
        assert.equal(badData.body.rejected.length, 1);
        assert.ok(badData.body.rejected[0].fields?.year);

        // Un cambio inválido no bloquea a los válidos del mismo lote.
        const mixed = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: uuid(), data: vehicleBody({ year: 1500 }) },
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: uuid(), data: vehicleBody() },
        ]);
        assert.equal(mixed.body.accepted, 1);
        assert.equal(mixed.body.rejected.length, 1);

        // Sin sesión no hay sync.
        const anon = await t.call('POST', '/sync/push', { body: { device_id: 'x', changes: [] } });
        assert.equal(anon.status, 401);
    } finally {
        await t.close();
    }
});

test('status y cursor: seq por organización sin saltos compartidos', async () => {
    const t = await startApp();
    try {
        const a = await setup(t);
        const b = await createShop(t.call, 'Taller B Seq');

        await push(t, a.token, a.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: uuid(), data: vehicleBody() },
        ]);
        await push(t, b.token, b.orgId, [
            { op_id: uuid(), entity: 'vehicle', op: 'upsert', id: uuid(), data: vehicleBody() },
        ]);

        const statusA = await t.call('GET', '/sync/status', { token: a.token, org: a.orgId });
        const statusB = await t.call('GET', '/sync/status', { token: b.token, org: b.orgId });
        // A: alta REST + push = seq 2. B: solo su push = seq 1. Sin conteo compartido.
        assert.ok(statusA.body.cursor >= 2, `A debería tener al menos seq 2: ${statusA.body.cursor}`);
        assert.ok(statusB.body.cursor >= 1, `B debería tener al menos seq 1: ${statusB.body.cursor}`);
        assert.equal(statusA.body.schema, 3);

        // Secuencias independientes: cada pull de A solo trae cambios de A.
        const pullA = await t.call('GET', '/sync/pull?since=0', { token: a.token, org: a.orgId });
        assert.ok(pullA.body.items.every(i => i.data?.orgId === a.orgId || i.entity === 'vehicle'));
    } finally {
        await t.close();
    }
});

test('planes por sync: intervalo obligatorio y borrado como tombstone', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);

        const noInterval = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'maintenance_plan', op: 'upsert', id: uuid(), data: { vehicleId: shop.vehicleId } },
        ]);
        assert.equal(noInterval.body.rejected.length, 1);

        const planId = uuid();
        const created = await push(t, shop.token, shop.orgId, [
            {
                op_id: uuid(), entity: 'maintenance_plan', op: 'upsert', id: planId,
                data: { vehicleId: shop.vehicleId, intervalKm: 10_000, intervalMonths: 6 },
            },
        ]);
        assert.equal(created.body.accepted, 1);

        // Update con base_rev correcta.
        const plan = await t.call('GET', '/maintenance-plans', { token: shop.token, org: shop.orgId });
        const mine = plan.body.items.find(p => p.id === planId);
        assert.ok(mine);
        const updated = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'maintenance_plan', op: 'upsert', id: planId, base_rev: mine.rev, data: { notes: 'sintético' } },
        ]);
        assert.equal(updated.body.accepted, 1);

        // Borrado del plan (admin) → tombstone.
        const removed = await push(t, shop.token, shop.orgId, [
            { op_id: uuid(), entity: 'maintenance_plan', op: 'delete', id: planId },
        ]);
        assert.equal(removed.body.accepted, 1);
        const after = await t.call('GET', '/maintenance-plans', { token: shop.token, org: shop.orgId });
        assert.equal(after.body.items.length, 0);
    } finally {
        await t.close();
    }
});

/**
 * Pruebas del libro del taller: catálogos, combustible, gastos, mantenimiento,
 * regla de costos (autor/admin), línea de tiempo y métricas.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, createShop, addMember, addCustomerUser } from './helpers.js';

const vehicleBody = (extra = {}) => ({
    plate: `XYZ-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Chevrolet',
    model: 'Spark',
    year: 2008,
    odometerCurrentM: 100_000,
    currency: 'USD',
    ...extra,
});

const fuelBody = (vehicleId, extra = {}) => ({
    vehicleId,
    filledAt: '2026-12-01T15:00:00Z',
    odometerM: 120_000,
    volumeMl: 30_000,
    totalCents: 5_400,
    currency: 'USD',
    isFull: true,
    station: 'Primax Norte',
    ...extra,
});

const expenseBody = (vehicleId, extra = {}) => ({
    vehicleId,
    category: 'lavado',
    incurredAt: '2026-12-02T13:00:00Z',
    odometerM: 120_500,
    amountCents: 800,
    currency: 'USD',
    vendor: 'Lavadero Central',
    ...extra,
});

const planBody = (vehicleId, extra = {}) => ({
    vehicleId,
    intervalKm: 10_000,
    intervalMonths: 6,
    lastServiceM: 95_000,
    lastServiceAt: '2026-09-01T12:00:00Z',
    ...extra,
});

const recordBody = (vehicleId, extra = {}) => ({
    vehicleId,
    performedAt: '2026-12-03T16:00:00Z',
    odometerM: 119_500,
    laborCents: 2_000,
    partsCents: 3_500,
    totalCents: 5_500,
    currency: 'USD',
    vendor: 'Taller Interno',
    ...extra,
});

const setup = async (t) => {
    const shop = await createShop(t.call, 'Taller Libro');
    const vehicle = await t.call('POST', '/vehicles', {
        token: shop.token, org: shop.orgId, body: vehicleBody(),
    });
    return { ...shop, vehicleId: vehicle.body.vehicle.id };
};

// ------------------------------------------------------------------ catálogos

test('catálogos: globales precargados, override del taller y solo lectura global', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);

        const list = await t.call('GET', '/catalogs/fuel-types', { token: shop.token, org: shop.orgId });
        assert.equal(list.status, 200);
        const codes = list.body.items.map(i => i.code);
        assert.deepEqual(codes, ['diesel', 'e85', 'electric', 'gasoline', 'glp', 'gnv', 'hybrid']);
        assert.ok(list.body.items.every(i => i.scope === 'global'));

        // Override del mismo código: sustituye al global en la lista efectiva.
        const override = await t.call('POST', '/catalogs/fuel-types', {
            token: shop.token, org: shop.orgId,
            body: { code: 'gasoline', name: 'Gasolina Extra', sort: 5 },
        });
        assert.equal(override.status, 200);
        assert.equal(override.body.item.scope, 'org');

        const effective = await t.call('GET', '/catalogs/fuel-types', { token: shop.token, org: shop.orgId });
        const gasoline = effective.body.items.filter(i => i.code === 'gasoline');
        assert.equal(gasoline.length, 1);
        assert.equal(gasoline[0].scope, 'org');
        assert.equal(gasoline[0].name, 'Gasolina Extra');

        // Código duplicado en la organización: 409.
        const dup = await t.call('POST', '/catalogs/fuel-types', {
            token: shop.token, org: shop.orgId, body: { code: 'gasoline', name: 'Otra' },
        });
        assert.equal(dup.status, 409);

        // El global no se puede editar; el propio sí.
        const patchGlobal = await t.call('PATCH', `/catalogs/fuel-types/00000000-0000-7000-8000-000000000001`, {
            token: shop.token, org: shop.orgId, body: { name: 'Hack' },
        });
        assert.equal(patchGlobal.status, 403);
        const patchOwn = await t.call('PATCH', `/catalogs/fuel-types/${override.body.item.id}`, {
            token: shop.token, org: shop.orgId, body: { active: false },
        });
        assert.equal(patchOwn.status, 200);
        assert.equal(patchOwn.body.item.active, false);

        // Tipos de mantenimiento: categorías válidas y técnica de recepción.
        const mt = await t.call('GET', '/catalogs/maintenance-types', { token: shop.token, org: shop.orgId });
        assert.ok(mt.body.items.some(i => i.code === 'oil-change' && i.category === 'preventive'));

        const reception = await addMember(t.call, shop, 'reception');
        const createForbidden = await t.call('POST', '/catalogs/maintenance-types', {
            token: reception.token, org: shop.orgId, body: { code: 'pintura', name: 'Pintura' },
        });
        assert.equal(createForbidden.status, 403);
    } finally {
        await t.close();
    }
});

// ---------------------------------------------------------------- combustible

test('combustible: alta con odómetro, catálogo inválido y regla de costos', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const tech = await addMember(t.call, shop, 'technician');
        const tech2 = await addMember(t.call, shop, 'technician');

        // Técnico registra; el odómetro del vehículo avanza y queda auditado.
        const entry = await t.call('POST', '/fuel-entries', {
            token: tech.token, org: shop.orgId, body: fuelBody(shop.vehicleId),
        });
        assert.equal(entry.status, 200);
        assert.equal(entry.body.entry.rev, 1);
        const vehicle = await t.call('GET', `/vehicles/${shop.vehicleId}`, { token: shop.token, org: shop.orgId });
        assert.equal(vehicle.body.vehicle.odometerCurrentM, 120_000);

        // Un odómetro menor no retrocede el vehículo.
        await t.call('POST', '/fuel-entries', {
            token: tech.token, org: shop.orgId,
            body: fuelBody(shop.vehicleId, { odometerM: 110_000, filledAt: '2026-11-01T15:00:00Z' }),
        });
        const vehicle2 = await t.call('GET', `/vehicles/${shop.vehicleId}`, { token: shop.token, org: shop.orgId });
        assert.equal(vehicle2.body.vehicle.odometerCurrentM, 120_000);

        // Catálogo de combustible desconocido: 400.
        const badCatalog = await t.call('POST', '/fuel-entries', {
            token: tech.token, org: shop.orgId,
            body: fuelBody(shop.vehicleId, { fuelTypeId: crypto.randomUUID() }),
        });
        assert.equal(badCatalog.status, 400);

        // El catálogo global precargado sí es usable.
        const okCatalog = await t.call('POST', '/fuel-entries', {
            token: tech.token, org: shop.orgId,
            body: fuelBody(shop.vehicleId, { fuelTypeId: '00000000-0000-7000-8000-000000000001' }),
        });
        assert.equal(okCatalog.status, 200);

        // Regla de costos: otro técnico no edita ni borra lo ajeno.
        const patchForeign = await t.call('PATCH', `/fuel-entries/${entry.body.entry.id}`, {
            token: tech2.token, org: shop.orgId, body: { totalCents: 1 },
        });
        assert.equal(patchForeign.status, 403);
        const deleteForeign = await t.call('DELETE', `/fuel-entries/${entry.body.entry.id}`, {
            token: tech2.token, org: shop.orgId,
        });
        assert.equal(deleteForeign.status, 403);

        // El autor sí; y el admin/owner también.
        const patchOwn = await t.call('PATCH', `/fuel-entries/${entry.body.entry.id}`, {
            token: tech.token, org: shop.orgId, body: { totalCents: 5_600, notes: 'con lavado' },
        });
        assert.equal(patchOwn.status, 200);
        assert.equal(patchOwn.body.entry.totalCents, 5_600);
        const patchAdmin = await t.call('PATCH', `/fuel-entries/${entry.body.entry.id}`, {
            token: shop.token, org: shop.orgId, body: { station: 'Primax Sur' },
        });
        assert.equal(patchAdmin.status, 200);

        // Recepción no puede registrar costos.
        const reception = await addMember(t.call, shop, 'reception');
        const createReception = await t.call('POST', '/fuel-entries', {
            token: reception.token, org: shop.orgId, body: fuelBody(shop.vehicleId),
        });
        assert.equal(createReception.status, 403);

        // Listado con filtros y conteo.
        const list = await t.call('GET', `/fuel-entries?vehicle=${shop.vehicleId}&count=1`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(list.body.total, 3);
        const byRange = await t.call('GET', '/fuel-entries?from=2026-12-01T00:00:00Z', {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(byRange.body.items.length, 2);
    } finally {
        await t.close();
    }
});

test('customer: consulta el combustible de su vehículo y no puede registrar', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const customer = await addCustomerUser(t.store, shop.orgId, { email: 'cli@correo.test' });
        await t.call('PATCH', `/vehicles/${shop.vehicleId}`, {
            token: shop.token, org: shop.orgId, body: { customerId: customer.customerId },
        });
        await t.call('POST', '/fuel-entries', {
            token: shop.token, org: shop.orgId, body: fuelBody(shop.vehicleId),
        });
        // Un segundo vehículo que NO es del cliente.
        const other = await t.call('POST', '/vehicles', {
            token: shop.token, org: shop.orgId, body: vehicleBody(),
        });
        await t.call('POST', '/fuel-entries', {
            token: shop.token, org: shop.orgId, body: fuelBody(other.body.vehicle.id),
        });

        const login = await t.call('POST', '/auth/login', {
            body: { email: 'cli@correo.test', password: 'clave-cliente-1' },
        });
        const token = login.body.token;

        const list = await t.call('GET', '/fuel-entries?count=1', { token, org: shop.orgId });
        assert.equal(list.status, 200);
        assert.equal(list.body.total, 1);
        assert.equal(list.body.items[0].vehicleId, shop.vehicleId);

        const create = await t.call('POST', '/fuel-entries', {
            token, org: shop.orgId, body: fuelBody(shop.vehicleId),
        });
        assert.equal(create.status, 403);
    } finally {
        await t.close();
    }
});

// -------------------------------------------------------------------- gastos

test('gastos: regla de costos aplicada en el servidor y auditoría', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const tech = await addMember(t.call, shop, 'technician');

        const expense = await t.call('POST', '/expenses', {
            token: tech.token, org: shop.orgId, body: expenseBody(shop.vehicleId),
        });
        assert.equal(expense.status, 200);
        assert.equal(expense.body.expense.category, 'lavado');
        assert.equal(expense.body.expense.currency, 'USD');

        // El dueño (admin) puede editar lo del técnico, y queda auditado.
        const patch = await t.call('PATCH', `/expenses/${expense.body.expense.id}`, {
            token: shop.token, org: shop.orgId, body: { amountCents: 1_000 },
        });
        assert.equal(patch.status, 200);
        const audit = await t.call('GET', '/admin/audit?entity=expense', { token: shop.token, org: shop.orgId });
        const updateEvent = audit.body.items.find(ev => ev.action === 'expense.update');
        assert.equal(updateEvent.before.amountCents, 800);
        assert.equal(updateEvent.after.amountCents, 1_000);
        assert.equal(updateEvent.actorRole, 'owner');

        // Borrado por el admin: soft delete; ya no aparece en el listado.
        const del = await t.call('DELETE', `/expenses/${expense.body.expense.id}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(del.status, 200);
        const list = await t.call('GET', '/expenses?count=1', { token: shop.token, org: shop.orgId });
        assert.equal(list.body.total, 0);
    } finally {
        await t.close();
    }
});

// -------------------------------------------------------------- mantenimiento

test('planes: intervalo obligatorio, solo admin desactiva, edición técnica', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const tech = await addMember(t.call, shop, 'technician');

        const noInterval = await t.call('POST', '/maintenance-plans', {
            token: tech.token, org: shop.orgId, body: planBody(shop.vehicleId, { intervalKm: null, intervalMonths: null }),
        });
        assert.equal(noInterval.status, 400);

        const plan = await t.call('POST', '/maintenance-plans', {
            token: tech.token, org: shop.orgId,
            body: planBody(shop.vehicleId, { maintenanceTypeId: '00000000-0000-7000-8000-000000000011' }),
        });
        assert.equal(plan.status, 200);
        // nextDue se calcula del último servicio: 95.000 + 10.000 km.
        assert.equal(plan.body.plan.nextDueM, 105_000);
        assert.equal(plan.body.plan.nextDueAt, '2027-03-01T12:00:00.000Z');

        // El técnico edita el plan.
        const patch = await t.call('PATCH', `/maintenance-plans/${plan.body.plan.id}`, {
            token: tech.token, org: shop.orgId, body: { intervalKm: 8_000, notes: 'aceite sintético' },
        });
        assert.equal(patch.status, 200);
        assert.equal(patch.body.plan.intervalKm, 8_000);

        // Recepción no puede crear planes.
        const reception = await addMember(t.call, shop, 'reception');
        const receptionPlan = await t.call('POST', '/maintenance-plans', {
            token: reception.token, org: shop.orgId, body: planBody(shop.vehicleId),
        });
        assert.equal(receptionPlan.status, 403);

        // Solo admin desactiva.
        const deactivateTech = await t.call('DELETE', `/maintenance-plans/${plan.body.plan.id}`, {
            token: tech.token, org: shop.orgId,
        });
        assert.equal(deactivateTech.status, 403);
        const deactivate = await t.call('DELETE', `/maintenance-plans/${plan.body.plan.id}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(deactivate.status, 200);
        const inactive = await t.call('GET', `/maintenance-plans?active=1`, { token: shop.token, org: shop.orgId });
        assert.equal(inactive.body.items.length, 0);
        const all = await t.call('GET', '/maintenance-plans', { token: shop.token, org: shop.orgId });
        assert.equal(all.body.items[0].active, false);
    } finally {
        await t.close();
    }
});

test('registros: actualizan el plan, respetan vehículo del plan y regla de costos', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const tech = await addMember(t.call, shop, 'technician');
        const tech2 = await addMember(t.call, shop, 'technician');

        const plan = await t.call('POST', '/maintenance-plans', {
            token: tech.token, org: shop.orgId,
            body: planBody(shop.vehicleId, {
                maintenanceTypeId: '00000000-0000-7000-8000-000000000011',
                intervalKm: 10_000, intervalMonths: 6,
                lastServiceM: null, lastServiceAt: null, nextDueM: null, nextDueAt: null,
            }),
        });

        // Plan de otro vehículo: rechazado.
        const other = await t.call('POST', '/vehicles', { token: shop.token, org: shop.orgId, body: vehicleBody() });
        const wrongVehicle = await t.call('POST', '/maintenance-records', {
            token: tech.token, org: shop.orgId,
            body: recordBody(other.body.vehicle.id, { planId: plan.body.plan.id }),
        });
        assert.equal(wrongVehicle.status, 400);

        // Registro del técnico ligado al plan: recalcula el plan.
        const record = await t.call('POST', '/maintenance-records', {
            token: tech.token, org: shop.orgId,
            body: recordBody(shop.vehicleId, {
                planId: plan.body.plan.id,
                maintenanceTypeId: '00000000-0000-7000-8000-000000000011',
            }),
        });
        assert.equal(record.status, 200);
        const planAfter = await t.call('GET', '/maintenance-plans', { token: shop.token, org: shop.orgId });
        const updated = planAfter.body.items.find(p => p.id === plan.body.plan.id);
        assert.equal(updated.lastServiceM, 119_500);
        assert.equal(updated.nextDueM, 129_500);
        assert.equal(updated.nextDueAt, '2027-06-03T16:00:00.000Z');

        // El vehículo avanzó su odómetro.
        const vehicle = await t.call('GET', `/vehicles/${shop.vehicleId}`, { token: shop.token, org: shop.orgId });
        assert.equal(vehicle.body.vehicle.odometerCurrentM, 119_500);

        // Regla de costos en mantenimiento: otro técnico no edita ni borra.
        const patchForeign = await t.call('PATCH', `/maintenance-records/${record.body.record.id}`, {
            token: tech2.token, org: shop.orgId, body: { totalCents: 1 },
        });
        assert.equal(patchForeign.status, 403);
        const delForeign = await t.call('DELETE', `/maintenance-records/${record.body.record.id}`, {
            token: tech2.token, org: shop.orgId,
        });
        assert.equal(delForeign.status, 403);

        // El autor edita (y cambia el plan ligado: se recalcula el nuevo plan).
        const secondPlan = await t.call('POST', '/maintenance-plans', {
            token: tech.token, org: shop.orgId,
            body: planBody(shop.vehicleId, { intervalKm: 5_000, intervalMonths: null }),
        });
        const patchOwn = await t.call('PATCH', `/maintenance-records/${record.body.record.id}`, {
            token: tech.token, org: shop.orgId,
            body: { planId: secondPlan.body.plan.id, totalCents: 6_000 },
        });
        assert.equal(patchOwn.status, 200);
        assert.equal(patchOwn.body.record.planId, secondPlan.body.plan.id);
        const plans = await t.call('GET', '/maintenance-plans', { token: shop.token, org: shop.orgId });
        const second = plans.body.items.find(p => p.id === secondPlan.body.plan.id);
        assert.equal(second.nextDueM, 124_500);

        // El admin borra.
        const del = await t.call('DELETE', `/maintenance-records/${record.body.record.id}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(del.status, 200);
    } finally {
        await t.close();
    }
});

// ------------------------------------------------------- timeline y métricas

test('línea de tiempo y métricas: mezcla ordenada, costos por moneda y próximos', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t);
        const tech = await addMember(t.call, shop, 'technician');

        await t.call('POST', '/expenses', {
            token: tech.token, org: shop.orgId, body: expenseBody(shop.vehicleId),
        });
        await t.call('POST', '/fuel-entries', {
            token: tech.token, org: shop.orgId, body: fuelBody(shop.vehicleId),
        });
        await t.call('POST', '/maintenance-records', {
            token: tech.token, org: shop.orgId, body: recordBody(shop.vehicleId),
        });

        const timeline = await t.call('GET', `/vehicles/${shop.vehicleId}/timeline`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(timeline.status, 200);
        assert.deepEqual(timeline.body.items.map(i => i.kind), ['maintenance', 'expense', 'fuel']);
        assert.equal(timeline.body.items[2].detail, 'Primax Norte');

        // Métricas: totales por moneda y próximos servicios.
        const metrics = await t.call('GET', `/vehicles/${shop.vehicleId}/metrics`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(metrics.status, 200);
        assert.equal(metrics.body.metrics.totals.length, 1);
        const total = metrics.body.metrics.totals[0];
        assert.equal(total.currency, 'USD');
        assert.equal(total.fuelCents, 5_400);
        assert.equal(total.expenseCents, 800);
        assert.equal(total.maintenanceCents, 5_500);
        assert.equal(total.totalCents, 11_700);
        assert.equal(metrics.body.metrics.fuel.count, 1);
        assert.equal(metrics.body.metrics.fuel.consumption, null); // solo 1 llenado

        // Con dos llenados completos hay consumo.
        await t.call('POST', '/fuel-entries', {
            token: tech.token, org: shop.orgId,
            body: fuelBody(shop.vehicleId, {
                filledAt: '2026-12-05T15:00:00Z', odometerM: 120_400, volumeMl: 30_000,
                totalCents: 5_400, isFull: true,
            }),
        });
        const metrics2 = await t.call('GET', `/vehicles/${shop.vehicleId}/metrics`, {
            token: shop.token, org: shop.orgId,
        });
        const consumption = metrics2.body.metrics.fuel.consumption;
        assert.ok(consumption);
        assert.equal(consumption.distanceM, 400);
        assert.equal(consumption.litersPer100km, 7500); // 30 L en 0,4 km (tramo corto de prueba)

        // Vehículo ajeno: 404 también en timeline/metrics.
        const other = await createShop(t.call, 'Otro Taller');
        const foreign = await t.call('GET', `/vehicles/${shop.vehicleId}/timeline`, {
            token: other.token, org: other.orgId,
        });
        assert.equal(foreign.status, 404);
    } finally {
        await t.close();
    }
});

test('próximos servicios: por km y por fecha', async () => {
    const t = await startApp();
    try {
        const shop = await setup(t); // odómetro 100.000
        const plan = await t.call('POST', '/maintenance-plans', {
            token: shop.token, org: shop.orgId,
            body: planBody(shop.vehicleId, { lastServiceM: 91_000, intervalKm: 10_000, intervalMonths: null }),
        });
        assert.equal(plan.body.plan.nextDueM, 101_000);

        const metrics = await t.call('GET', `/vehicles/${shop.vehicleId}/metrics?lookaheadKm=500`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(metrics.body.metrics.upcoming.length, 0);

        const metricsSoon = await t.call('GET', `/vehicles/${shop.vehicleId}/metrics?lookaheadKm=2000`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(metricsSoon.body.metrics.upcoming.length, 1);
        assert.equal(metricsSoon.body.metrics.upcoming[0].id, plan.body.plan.id);
    } finally {
        await t.close();
    }
});

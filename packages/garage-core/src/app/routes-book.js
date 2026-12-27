/**
 * Rutas del libro del taller: catálogos, combustible, gastos, mantenimiento,
 * línea de tiempo y métricas (docs §8.4 y §8.5).
 *
 * Reglas que se aplican aquí y no solo en la UI:
 * - Crear costos: `cost.write` (owner/admin/technician). Reception no.
 * - Editar o borrar un costo: solo su autor o un admin/owner (`canMutateCost`).
 * - Cada mutación escribe `audit_event` con before/after.
 * - Los catálogos globales son de solo lectura para los talleres.
 */
import {
    validate, withDefaults, uuidv7, canAccessVehicle, canMutateCost,
    CATALOG_TYPE_CREATE, CATALOG_TYPE_UPDATE,
    FUEL_ENTRY_CREATE, FUEL_ENTRY_UPDATE,
    EXPENSE_CREATE, EXPENSE_UPDATE,
    MAINTENANCE_PLAN_CREATE, MAINTENANCE_PLAN_UPDATE,
    MAINTENANCE_RECORD_CREATE, MAINTENANCE_RECORD_UPDATE,
} from '@obd2/shop-core';
import { forbidden, notFound, conflict, badRequest } from '../errors.js';
import { transaction } from './db.js';
import { addMonths } from '../data-utils.js';

const pageParams = (query) => ({
    limit: Math.min(Math.max(1, Number(query.get('limit')) || 50), 200),
    offset: Math.max(0, Number(query.get('offset')) || 0),
});

export function registerBookRoutes(router, { store, db, audit }) {
    // ------------------------------------------------------------ utilidades

    /** Vehículo visible para el actor o 404 (sin filtrar existencia). */
    const readableVehicle = async (ctx, vehicleId) => {
        const vehicle = await store.getVehicle(ctx.orgId, vehicleId);
        if (!vehicle || !canAccessVehicle({ role: ctx.role, userId: ctx.userId }, vehicle)) {
            throw notFound('Vehículo no encontrado');
        }
        return vehicle;
    };

    /** Los customers solo listan costos de sus propios vehículos. */
    const customerVehicleIds = async (ctx) => {
        const own = await store.getCustomerByUser(ctx.orgId, ctx.userId);
        if (!own) return [];
        return (await store.listVehicles(ctx.orgId, { customerId: own.id, limit: 200 })).items.map(v => v.id);
    };

    const listFilters = async (ctx) => {
        const { limit, offset } = pageParams(ctx.query);
        const filters = { limit, offset, count: ctx.query.get('count') === '1' };
        if (ctx.query.get('vehicle')) filters.vehicleId = ctx.query.get('vehicle');
        if (ctx.query.get('location')) filters.locationId = ctx.query.get('location');
        if (ctx.query.get('from')) filters.from = ctx.query.get('from');
        if (ctx.query.get('to')) filters.to = ctx.query.get('to');
        if (ctx.role === 'customer') {
            const ids = await customerVehicleIds(ctx);
            if (!ids.length) return null; // lista vacía garantizada
            filters.vehicleIds = ids;
        }
        return filters;
    };

    const assertCatalogUsable = async (kind, orgId, id, field) => {
        if (id && !(await store.isCatalogUsable(kind, orgId, id))) {
            throw badRequest('El catálogo indicado no existe o está inactivo', { [field]: 'desconocido' });
        }
    };

    const defaultCurrency = async (ctx, vehicle, value) => value
        ?? vehicle.currency ?? (await store.getOrg(ctx.orgId))?.currency ?? 'USD';

    /** El odómetro del vehículo avanza con los registros, nunca retrocede aquí. */
    const advanceOdometer = async (ctx, vehicle, odometerM) => {
        if (!Number.isInteger(odometerM)) return;
        if (vehicle.odometerCurrentM != null && odometerM <= vehicle.odometerCurrentM) return;
        const before = await store.getVehicle(ctx.orgId, vehicle.id);
        const updated = await store.updateVehicle(ctx.orgId, vehicle.id, { odometerCurrentM: odometerM });
        await audit(ctx, 'vehicle.update', 'vehicle', vehicle.id, { before, after: updated });
    };

    const assertCostOwnership = (ctx, row) => {
        if (!canMutateCost({ role: ctx.role, actorId: ctx.userId, authorId: row.createdBy })) {
            throw forbidden('Solo el autor o un administrador puede modificar este costo');
        }
    };

    const loadCost = async (ctx, loader) => {
        const row = await loader(ctx.orgId, ctx.params.id);
        if (!row) throw notFound('Registro no encontrado');
        return row;
    };

    const emptyList = (count) => ({ items: [], ...(count ? { total: 0 } : {}) });

    // ------------------------------------------------------------ catálogos

    const catalogRoutes = async (kind, path) => {
        router.add('GET', `/catalogs/${path}`, { scope: 'org', capability: 'catalog.read' }, async (ctx) => ({
            items: await store.listCatalog(kind, ctx.orgId, { includeInactive: ctx.query.get('all') === '1' }),
        }));

        router.add('POST', `/catalogs/${path}`, { scope: 'org', capability: 'catalog.manage' }, async (ctx) => {
            const input = withDefaults(validate(CATALOG_TYPE_CREATE, ctx.body), { sort: 0, active: true });
            if (await store.findCatalogByCode(kind, ctx.orgId, input.code)) {
                throw conflict('El taller ya tiene ese código', 'code_exists');
            }
            return await transaction(db, async () => {
                const item = await store.createCatalog(kind, { id: uuidv7(), orgId: ctx.orgId, ...input });
                await audit(ctx, 'catalog.create', kind === 'fuel' ? 'fuel_type' : 'maintenance_type',
                    item.id, { after: item });
                return { item };
            });
        });

        router.add('PATCH', `/catalogs/${path}/:id`, { scope: 'org', capability: 'catalog.manage' }, async (ctx) => {
            const data = validate(CATALOG_TYPE_UPDATE, ctx.body, { partial: true });
            return await transaction(db, async () => {
                const found = await store.getOrgCatalog(kind, ctx.orgId, ctx.params.id);
                if (!found) throw notFound('Elemento de catálogo no encontrado');
                if (found.isGlobal) throw forbidden('El catálogo global es de solo lectura');
                const before = found.row;
                const item = await store.updateCatalog(kind, ctx.orgId, ctx.params.id, data);
                await audit(ctx, 'catalog.update', kind === 'fuel' ? 'fuel_type' : 'maintenance_type',
                    ctx.params.id, { before, after: item });
                return { item };
            });
        });
    };

    catalogRoutes('fuel', 'fuel-types');
    catalogRoutes('maintenance', 'maintenance-types');

    // ------------------------------------------------------------ combustible

    router.add('GET', '/fuel-entries', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const filters = await listFilters(ctx);
        return filters === null ? emptyList(ctx.query.get('count') === '1')
            : await store.listFuelEntries(ctx.orgId, filters);
    });

    router.add('POST', '/fuel-entries', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const input = validate(FUEL_ENTRY_CREATE, ctx.body);
        const vehicle = await store.getVehicle(ctx.orgId, input.vehicleId);
        if (!vehicle) throw notFound('Vehículo no encontrado');
        await assertCatalogUsable('fuel', ctx.orgId, input.fuelTypeId ?? null, 'fuelTypeId');
        return await transaction(db, async () => {
            const entry = await store.createFuelEntry({
                id: uuidv7(), orgId: ctx.orgId, createdBy: ctx.userId, ...input,
                currency: await defaultCurrency(ctx, vehicle, input.currency),
            });
            await audit(ctx, 'fuel_entry.create', 'fuel_entry', entry.id, { after: entry });
            await advanceOdometer(ctx, vehicle, input.odometerM);
            return { entry };
        });
    });

    router.add('PATCH', '/fuel-entries/:id', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const data = validate(FUEL_ENTRY_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await loadCost(ctx, store.getFuelEntry.bind(store));
            assertCostOwnership(ctx, before);
            await assertCatalogUsable('fuel', ctx.orgId, data.fuelTypeId ?? null, 'fuelTypeId');
            const entry = await store.updateFuelEntry(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'fuel_entry.update', 'fuel_entry', ctx.params.id, { before, after: entry });
            if (data.odometerM != null) {
                await advanceOdometer(ctx, await store.getVehicle(ctx.orgId, before.vehicleId), data.odometerM);
            }
            return { entry };
        });
    });

    router.add('DELETE', '/fuel-entries/:id', { scope: 'org', capability: 'cost.write' }, async (ctx) => (
        await transaction(db, async () => {
            const before = await loadCost(ctx, store.getFuelEntry.bind(store));
            assertCostOwnership(ctx, before);
            await store.deleteFuelEntry(ctx.orgId, ctx.params.id);
            await audit(ctx, 'fuel_entry.delete', 'fuel_entry', ctx.params.id, { before });
            return { deleted: true };
        })
    ));

    // ------------------------------------------------------------ gastos

    router.add('GET', '/expenses', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const filters = await listFilters(ctx);
        return filters === null ? emptyList(ctx.query.get('count') === '1')
            : await store.listExpenses(ctx.orgId, filters);
    });

    router.add('POST', '/expenses', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const input = validate(EXPENSE_CREATE, ctx.body);
        const vehicle = await store.getVehicle(ctx.orgId, input.vehicleId);
        if (!vehicle) throw notFound('Vehículo no encontrado');
        return await transaction(db, async () => {
            const expense = await store.createExpense({
                id: uuidv7(), orgId: ctx.orgId, createdBy: ctx.userId, ...input,
                currency: await defaultCurrency(ctx, vehicle, input.currency),
            });
            await audit(ctx, 'expense.create', 'expense', expense.id, { after: expense });
            await advanceOdometer(ctx, vehicle, input.odometerM);
            return { expense };
        });
    });

    router.add('PATCH', '/expenses/:id', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const data = validate(EXPENSE_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await loadCost(ctx, store.getExpense.bind(store));
            assertCostOwnership(ctx, before);
            const expense = await store.updateExpense(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'expense.update', 'expense', ctx.params.id, { before, after: expense });
            if (data.odometerM != null) {
                await advanceOdometer(ctx, await store.getVehicle(ctx.orgId, before.vehicleId), data.odometerM);
            }
            return { expense };
        });
    });

    router.add('DELETE', '/expenses/:id', { scope: 'org', capability: 'cost.write' }, async (ctx) => (
        await transaction(db, async () => {
            const before = await loadCost(ctx, store.getExpense.bind(store));
            assertCostOwnership(ctx, before);
            await store.deleteExpense(ctx.orgId, ctx.params.id);
            await audit(ctx, 'expense.delete', 'expense', ctx.params.id, { before });
            return { deleted: true };
        })
    ));

    // ------------------------------------------------------------ planes

    router.add('GET', '/maintenance-plans', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const filters = await listFilters(ctx);
        if (filters === null) return emptyList(ctx.query.get('count') === '1');
        if (ctx.query.get('active') === '1') filters.activeOnly = true;
        return { items: await store.listMaintenancePlans(ctx.orgId, filters) };
    });

    router.add('POST', '/maintenance-plans', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const input = withDefaults(validate(MAINTENANCE_PLAN_CREATE, ctx.body), { active: true });
        if (input.intervalKm == null && input.intervalMonths == null) {
            throw badRequest('El plan necesita intervalo en km, en meses, o ambos', { intervalKm: 'requerido' });
        }
        const vehicle = await store.getVehicle(ctx.orgId, input.vehicleId);
        if (!vehicle) throw notFound('Vehículo no encontrado');
        await assertCatalogUsable('maintenance', ctx.orgId, input.maintenanceTypeId ?? null, 'maintenanceTypeId');
        const nextDueM = input.nextDueM
            ?? (input.lastServiceM != null && input.intervalKm != null
                ? input.lastServiceM + input.intervalKm : null);
        const nextDueAt = input.nextDueAt
            ?? (input.lastServiceAt != null && input.intervalMonths != null
                ? addMonths(input.lastServiceAt, input.intervalMonths) : null);
        return await transaction(db, async () => {
            const plan = await store.createMaintenancePlan({
                id: uuidv7(), orgId: ctx.orgId, createdBy: ctx.userId, ...input, nextDueM, nextDueAt,
            });
            await audit(ctx, 'maintenance_plan.create', 'maintenance_plan', plan.id, { after: plan });
            return { plan };
        });
    });

    router.add('PATCH', '/maintenance-plans/:id', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const data = validate(MAINTENANCE_PLAN_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await store.getMaintenancePlan(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Plan no encontrado');
            await assertCatalogUsable('maintenance', ctx.orgId, data.maintenanceTypeId ?? null, 'maintenanceTypeId');
            const plan = await store.updateMaintenancePlan(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'maintenance_plan.update', 'maintenance_plan', ctx.params.id, { before, after: plan });
            return { plan };
        });
    });

    router.add('DELETE', '/maintenance-plans/:id', { scope: 'org', capability: 'maintenance.plan.delete' }, async (ctx) => (
        await transaction(db, async () => {
            const before = await store.deactivateMaintenancePlan(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Plan no encontrado');
            await audit(ctx, 'maintenance_plan.deactivate', 'maintenance_plan', ctx.params.id, { before });
            return { deactivated: true };
        })
    ));

    // ------------------------------------------------------------ registros de servicio

    router.add('GET', '/maintenance-records', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const filters = await listFilters(ctx);
        return filters === null ? emptyList(ctx.query.get('count') === '1')
            : await store.listMaintenanceRecords(ctx.orgId, filters);
    });

    const assertPlanForVehicle = async (ctx, planId, vehicleId) => {
        if (!planId) return null;
        const plan = await store.getMaintenancePlan(ctx.orgId, planId);
        if (!plan) throw badRequest('El plan no existe', { planId: 'desconocido' });
        if (plan.vehicleId !== vehicleId) {
            throw badRequest('El plan pertenece a otro vehículo', { planId: 'vehículo-distinto' });
        }
        return plan;
    };

    router.add('POST', '/maintenance-records', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const input = validate(MAINTENANCE_RECORD_CREATE, ctx.body);
        const vehicle = await store.getVehicle(ctx.orgId, input.vehicleId);
        if (!vehicle) throw notFound('Vehículo no encontrado');
        await assertCatalogUsable('maintenance', ctx.orgId, input.maintenanceTypeId ?? null, 'maintenanceTypeId');
        await assertPlanForVehicle(ctx, input.planId ?? null, input.vehicleId);
        return await transaction(db, async () => {
            const record = await store.createMaintenanceRecord({
                id: uuidv7(), orgId: ctx.orgId, createdBy: ctx.userId, ...input,
                currency: await defaultCurrency(ctx, vehicle, input.currency),
            });
            await audit(ctx, 'maintenance_record.create', 'maintenance_record', record.id, { after: record });
            if (input.planId) {
                const plan = await store.applyRecordToPlan(ctx.orgId, input.planId, record);
                await audit(ctx, 'maintenance_plan.update', 'maintenance_plan', input.planId, { after: plan });
            }
            await advanceOdometer(ctx, vehicle, input.odometerM);
            return { record };
        });
    });

    router.add('PATCH', '/maintenance-records/:id', { scope: 'org', capability: 'cost.write' }, async (ctx) => {
        const data = validate(MAINTENANCE_RECORD_UPDATE, ctx.body, { partial: true });
        return await transaction(db, async () => {
            const before = await loadCost(ctx, store.getMaintenanceRecord.bind(store));
            assertCostOwnership(ctx, before);
            await assertCatalogUsable('maintenance', ctx.orgId, data.maintenanceTypeId ?? null, 'maintenanceTypeId');
            if (data.planId) await assertPlanForVehicle(ctx, data.planId, before.vehicleId);
            const record = await store.updateMaintenanceRecord(ctx.orgId, ctx.params.id, data);
            await audit(ctx, 'maintenance_record.update', 'maintenance_record', ctx.params.id, { before, after: record });
            if (data.planId && data.planId !== before.planId) {
                const plan = await store.applyRecordToPlan(ctx.orgId, data.planId, record);
                await audit(ctx, 'maintenance_plan.update', 'maintenance_plan', data.planId, { after: plan });
            }
            return { record };
        });
    });

    router.add('DELETE', '/maintenance-records/:id', { scope: 'org', capability: 'cost.write' }, async (ctx) => (
        await transaction(db, async () => {
            const before = await loadCost(ctx, store.getMaintenanceRecord.bind(store));
            assertCostOwnership(ctx, before);
            await store.deleteMaintenanceRecord(ctx.orgId, ctx.params.id);
            await audit(ctx, 'maintenance_record.delete', 'maintenance_record', ctx.params.id, { before });
            return { deleted: true };
        })
    ));

    // ------------------------------------------------------------ vehículo: historial y métricas

    router.add('GET', '/vehicles/:id/timeline', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const vehicle = await readableVehicle(ctx, ctx.params.id);
        const limit = pageParams(ctx.query).limit;
        return { items: await store.vehicleTimeline(ctx.orgId, vehicle.id, { limit }) };
    });

    router.add('GET', '/vehicles/:id/metrics', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const vehicle = await readableVehicle(ctx, ctx.params.id);
        const metrics = await store.vehicleMetrics(ctx.orgId, vehicle.id, {
            lookaheadKm: Math.max(0, Number(ctx.query.get('lookaheadKm')) || 1000),
            lookaheadDays: Math.max(1, Number(ctx.query.get('lookaheadDays')) || 30),
        });
        return { metrics };
    });

    // Cost report by period (month/year) - docs §8.8
    router.add('GET', '/vehicles/:id/cost-report', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const vehicle = await readableVehicle(ctx, ctx.params.id);
        const group = ctx.query.get('group') || 'month'; // 'month' | 'year'
        const from = ctx.query.get('from') ? new Date(ctx.query.get('from')) : null;
        const to = ctx.query.get('to') ? new Date(ctx.query.get('to')) : null;
        const report = await store.vehicleCostReport(ctx.orgId, vehicle.id, { group, from, to });
        return { report };
    });
}

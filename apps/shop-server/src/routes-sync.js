/**
 * Rutas de sincronización (docs §7 y §8.8).
 *
 * POST /sync/push   — lote idempotente de cambios (≤ 500 ops).
 * GET  /sync/pull   — cambios en orden de seq, incluidos tombstones.
 * GET  /sync/status — cursor, versión de esquema y hora del servidor.
 *
 * Reglas del contrato:
 * - El cliente genera los ids (UUID v7); el servidor no reasigna.
 * - `op_id` se aplica UNA vez (sync_operation); repetirlo es inofensivo.
 * - Entidades con `rev` (vehicle, customer, maintenance_plan): exigen
 *   `base_rev` coincidente o devuelven conflicto para que decida la UI.
 * - Entidades append-only (costos): si el mismo id difiere, gana el servidor
 *   y se informa por `conflicts`.
 * - Todo cambio queda en `change_log` para el pull de los demás dispositivos.
 */
import {
    validate, uuidv7, can, canMutateCost,
    VEHICLE_CREATE, VEHICLE_UPDATE, CUSTOMER_CREATE, CUSTOMER_UPDATE,
    MAINTENANCE_PLAN_CREATE, MAINTENANCE_PLAN_UPDATE,
    FUEL_ENTRY_CREATE, FUEL_ENTRY_UPDATE,
    EXPENSE_CREATE, EXPENSE_UPDATE,
    MAINTENANCE_RECORD_CREATE, MAINTENANCE_RECORD_UPDATE,
} from '@obd2/shop-core';
import { badRequest } from './errors.js';
import { transaction } from './db.js';

const MAX_OPS_PER_BATCH = 500;

/**
 * Registro de entidades sincronizables. `load`/`create`/`update`/`remove`
 * viven en el store (ya filtrado por org). `capability(op)` decide quién
 * puede emitir cada operación; `refs` valida referencias cruzadas.
 */
const SYNC_ENTITIES = {
    vehicle: {
        logVehicleId: (change) => change.id,
        createCapability: 'vehicle.create',
        updateCapability: 'vehicle.update',
        deleteCapability: 'vehicle.archive',
        revChecked: true,
        createSpec: VEHICLE_CREATE,
        updateSpec: VEHICLE_UPDATE,
        load: (store, orgId, id) => store.getVehicle(orgId, id),
        create: (store, orgId, change, ctx) => store.createVehicle({ id: change.id, orgId, ...change.data, createdBy: ctx.userId }),
        update: (store, orgId, id, data) => store.updateVehicle(orgId, id, data),
        remove: (store, orgId, id) => store.archiveVehicle(orgId, id),
        refs: (ctx, data, existing) => assertVehicleRefs(ctx, data, existing),
        uniqueChecks: (ctx, change, existing) => {
            if (!existing && change.data?.vin && ctx.store.findVehicleByVin(ctx.orgId, change.data.vin)) {
                return 'Ya existe un vehículo con ese VIN';
            }
            if (existing && change.data?.vin && change.data.vin !== existing.vin
                && ctx.store.findVehicleByVin(ctx.orgId, change.data.vin)) {
                return 'Ya existe un vehículo con ese VIN';
            }
            return null;
        },
    },
    customer: {
        logVehicleId: () => null,
        createCapability: 'customer.create',
        updateCapability: 'customer.update',
        deleteCapability: null, // REST no borra clientes; el push tampoco (v1)
        revChecked: true,
        createSpec: CUSTOMER_CREATE,
        updateSpec: CUSTOMER_UPDATE,
        load: (store, orgId, id) => store.getCustomer(orgId, id),
        create: (store, orgId, change, ctx) => store.createCustomer({ id: change.id, orgId, ...change.data }),
        update: (store, orgId, id, data) => store.updateCustomer(orgId, id, data),
        remove: () => { throw new Error('Los clientes no se borran por sincronización'); },
        refs: (ctx, data) => {
            if (data.userId && !ctx.store.getUser(data.userId)) return 'El usuario vinculado no existe';
            return null;
        },
    },
    maintenance_plan: {
        logVehicleId: (change, existing) => existing?.vehicleId ?? change.data?.vehicleId ?? null,
        createCapability: 'cost.write',
        updateCapability: 'cost.write',
        deleteCapability: 'maintenance.plan.delete',
        revChecked: true,
        createSpec: MAINTENANCE_PLAN_CREATE,
        updateSpec: MAINTENANCE_PLAN_UPDATE,
        load: (store, orgId, id) => store.getMaintenancePlan(orgId, id),
        create: (store, orgId, change, ctx) => store.createMaintenancePlan({ id: change.id, orgId, ...change.data, createdBy: ctx.userId }),
        update: (store, orgId, id, data) => store.updateMaintenancePlan(orgId, id, data),
        remove: (store, orgId, id) => store.softDeleteMaintenancePlan(orgId, id),
        refs: (ctx, data) => {
            if (data.maintenanceTypeId && !ctx.store.isCatalogUsable('maintenance', ctx.orgId, data.maintenanceTypeId)) {
                return 'El tipo de mantenimiento no existe o está inactivo';
            }
            return null;
        },
        extraCreateChecks: (ctx, change) => (
            change.data?.intervalKm == null && change.data?.intervalMonths == null
                ? 'El plan necesita intervalo en km o en meses' : null
        ),
    },
    fuel_entry: {
        logVehicleId: (change, existing) => existing?.vehicleId ?? change.data?.vehicleId ?? null,
        appendOnly: true,
        createCapability: 'cost.write',
        updateCapability: 'cost.write',
        deleteCapability: 'cost.write',
        isCost: true,
        createSpec: FUEL_ENTRY_CREATE,
        updateSpec: FUEL_ENTRY_UPDATE,
        load: (store, orgId, id) => store.getFuelEntry(orgId, id),
        create: (store, orgId, change, ctx) => store.createFuelEntry({ id: change.id, orgId, ...change.data, createdBy: ctx.userId }),
        update: (store, orgId, id, data) => store.updateFuelEntry(orgId, id, data),
        remove: (store, orgId, id) => store.deleteFuelEntry(orgId, id),
        refs: (ctx, data) => assertCostRefs(ctx, data, 'fuelTypeId'),
    },
    expense: {
        logVehicleId: (change, existing) => existing?.vehicleId ?? change.data?.vehicleId ?? null,
        appendOnly: true,
        createCapability: 'cost.write',
        updateCapability: 'cost.write',
        deleteCapability: 'cost.write',
        isCost: true,
        createSpec: EXPENSE_CREATE,
        updateSpec: EXPENSE_UPDATE,
        load: (store, orgId, id) => store.getExpense(orgId, id),
        create: (store, orgId, change, ctx) => store.createExpense({ id: change.id, orgId, ...change.data, createdBy: ctx.userId }),
        update: (store, orgId, id, data) => store.updateExpense(orgId, id, data),
        remove: (store, orgId, id) => store.deleteExpense(orgId, id),
        refs: (ctx, data) => assertCostRefs(ctx, data, null),
    },
    maintenance_record: {
        logVehicleId: (change, existing) => existing?.vehicleId ?? change.data?.vehicleId ?? null,
        appendOnly: true,
        createCapability: 'cost.write',
        updateCapability: 'cost.write',
        deleteCapability: 'cost.write',
        isCost: true,
        createSpec: MAINTENANCE_RECORD_CREATE,
        updateSpec: MAINTENANCE_RECORD_UPDATE,
        load: (store, orgId, id) => store.getMaintenanceRecord(orgId, id),
        create: (store, orgId, change, ctx) => store.createMaintenanceRecord({ id: change.id, orgId, ...change.data, createdBy: ctx.userId }),
        update: (store, orgId, id, data) => store.updateMaintenanceRecord(orgId, id, data),
        remove: (store, orgId, id) => store.deleteMaintenanceRecord(orgId, id),
        refs: (ctx, data) => assertCostRefs(ctx, data, 'maintenanceTypeId'),
        extraCreateChecks: (ctx, change) => {
            if (change.data?.planId) {
                const plan = ctx.store.getMaintenancePlan(ctx.orgId, change.data.planId);
                if (!plan) return 'El plan no existe';
                if (plan.vehicleId !== change.data.vehicleId) return 'El plan pertenece a otro vehículo';
            }
            return null;
        },
    },
};

function assertVehicleRefs(ctx, data, existing) {
    const merged = { ...existing, ...data };
    if (merged.homeLocationId && !ctx.store.getLocation(ctx.orgId, merged.homeLocationId)) {
        return 'La ubicación no pertenece a la organización';
    }
    if (merged.customerId && !ctx.store.getCustomer(ctx.orgId, merged.customerId)) {
        return 'El cliente no pertenece a la organización';
    }
    if (merged.fuelTypeId) return 'Catálogo de combustible no disponible todavía';
    return null;
}

function assertCostRefs(ctx, data, catalogField) {
    if (data.vehicleId && !ctx.store.getVehicle(ctx.orgId, data.vehicleId)) {
        return 'El vehículo no pertenece a la organización';
    }
    if (catalogField && data[catalogField] && !ctx.store.isCatalogUsable(
        catalogField === 'fuelTypeId' ? 'fuel' : 'maintenance', ctx.orgId, data[catalogField],
    )) {
        return 'El elemento de catálogo no existe o está inactivo';
    }
    return null;
}

/** Moneda por defecto como en las rutas REST. */
const fillDefaults = (ctx, data, existing) => {
    if (data.currency == null && existing?.currency == null) {
        const org = ctx.store.getOrg(ctx.orgId);
        if (org?.currency) data.currency = org.currency;
    }
};

export function registerSyncRoutes(router, { store, db, audit }) {
    // ------------------------------------------------------------ push

    router.add('POST', '/sync/push', { scope: 'org', capability: 'sync.push' }, (ctx) => {
        const body = ctx.body ?? {};
        const deviceId = String(body.device_id ?? '').trim().slice(0, 64);
        if (!deviceId) throw badRequest('device_id es obligatorio', { device_id: 'requerido' });
        const changes = body.changes;
        if (!Array.isArray(changes) || !changes.length) {
            throw badRequest('changes debe ser una lista con al menos una operación');
        }
        if (changes.length > MAX_OPS_PER_BATCH) {
            throw badRequest(`Máximo ${MAX_OPS_PER_BATCH} operaciones por lote`, { changes: 'batch_too_large' });
        }

        const accepted = [];
        const conflicts = [];
        const rejected = [];

        transaction(db, () => {
            for (const raw of changes) {
                const opId = String(raw?.op_id ?? '');
                const entity = String(raw?.entity ?? '');
                const op = String(raw?.op ?? 'upsert');
                const id = String(raw?.id ?? '');
                const spec = SYNC_ENTITIES[entity];

                if (!spec) { rejected.push({ opId, entity, id, reason: 'entidad no sincronizable' }); continue; }
                if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(opId)) {
                    rejected.push({ opId, entity, id, reason: 'op_id debe ser un UUID' }); continue;
                }

                // Idempotencia: un op_id ya visto repite su resultado original.
                const previous = store.getSyncOperation(ctx.orgId, opId);
                if (previous) {
                    if (previous.status === 'applied') accepted.push(opId);
                    else if (previous.status === 'conflict') conflicts.push({ opId, entity, id, reason: 'conflicto previo' });
                    else rejected.push({ opId, entity, id, reason: previous.status });
                    continue;
                }

                try {
                    const outcome = applyChange(ctx, spec, { opId, entity, op, id, baseRev: raw.base_rev, data: raw.data, deviceId });
                    if (outcome.status === 'applied') {
                        store.recordSyncOperation({
                            opId, orgId: ctx.orgId, deviceId, entity, entityId: id, status: 'applied',
                        });
                        accepted.push(opId);
                    } else {
                        store.recordSyncOperation({
                            opId, orgId: ctx.orgId, deviceId, entity, entityId: id,
                            status: 'conflict', detail: outcome.reason,
                        });
                        conflicts.push({
                            op_id: opId, entity, id, reason: outcome.reason,
                            ...(outcome.serverRev != null ? { server_rev: outcome.serverRev, server_data: outcome.serverData } : {}),
                        });
                    }
                } catch (error) {
                    const reason = error?.message ?? 'operación inválida';
                    store.recordSyncOperation({
                        opId, orgId: ctx.orgId, deviceId, entity, entityId: id,
                        status: 'rejected', detail: reason,
                    });
                    rejected.push({
                        op_id: opId, entity, id, reason,
                        ...(error?.fields ? { fields: error.fields } : {}),
                    });
                }
            }
        });

        return {
            accepted: accepted.length,
            conflicts,
            rejected,
            cursor: store.maxSeq(ctx.orgId),
        };
    });

    /** Aplica un cambio individual. Lanza para "rejected", devuelve conflicto o fila. */
    function applyChange(ctx, spec, change) {
        const { op, entity, id } = change;
        const existing = spec.load(ctx.store, ctx.orgId, id) ?? null;

        if (op === 'delete') {
            const cap = spec.deleteCapability ?? spec.updateCapability;
            if (!cap || !can(ctx.role, cap)) {
                throw new Error(`El rol "${ctx.role ?? 'desconocido'}" no puede borrar ${entity}`);
            }
            if (spec.isCost && existing && !canMutateCost({
                role: ctx.role, actorId: ctx.userId, authorId: existing.createdBy,
            })) {
                throw new Error('Solo el autor o un administrador puede borrar este costo');
            }
            if (existing) spec.remove(ctx.store, ctx.orgId, id);
            const seq = store.logChange({
                orgId: ctx.orgId, entity, entityId: id, op: 'delete',
                vehicleId: spec.logVehicleId(change, existing),
                actorUserId: ctx.userId, actorRole: ctx.role, deviceId: change.deviceId,
                payload: existing ?? { id },
            });
            if (existing) auditSync(ctx, `${entity}.delete`, entity, id, existing, null, change.deviceId);
            return { status: 'applied', seq };
        }

        if (op !== 'upsert') throw new Error(`Operación desconocida: ${op}`);

        // Creación o actualización.
        if (existing) {
            const updateCap = spec.updateCapability;
            if (!updateCap || !can(ctx.role, updateCap)) {
                throw new Error(`El rol "${ctx.role ?? 'desconocido'}" no puede actualizar ${entity}`);
            }
            if (spec.isCost && !canMutateCost({
                role: ctx.role, actorId: ctx.userId, authorId: existing.createdBy,
            })) {
                throw new Error('Solo el autor o un administrador puede modificar este costo');
            }

            // Append-only: si el id coincide y los datos difieren, gana el
            // servidor y se avisa (docs §7.4). Datos idénticos = reintento.
            if (spec.appendOnly) {
                const data = validate(spec.updateSpec, change.data ?? {}, { partial: true });
                const differs = Object.entries(data).some(([key, value]) =>
                    JSON.stringify(existing[key] ?? null) !== JSON.stringify(value ?? null));
                if (differs) {
                    return {
                        status: 'conflict',
                        reason: 'el registro ya existe en el servidor con otros datos',
                        serverRev: existing.rev,
                        serverData: existing,
                    };
                }
                return { status: 'applied' }; // idempotente, sin nuevo cambio
            }

            if (spec.revChecked) {
                if (change.baseRev == null) throw new Error('base_rev es obligatorio para actualizar');
                if (Number(change.baseRev) !== Number(existing.rev)) {
                    return { status: 'conflict', reason: 'revisión desactualizada', serverRev: existing.rev, serverData: existing };
                }
            }

            const data = validate(spec.updateSpec, change.data ?? {}, { partial: true });
            const refError = spec.refs?.(ctx, data, existing);
            if (refError) throw new Error(refError);
            const uniqueError = spec.uniqueChecks?.(ctx, change, existing);
            if (uniqueError) throw new Error(uniqueError);

            const before = existing;
            const row = spec.update(ctx.store, ctx.orgId, id, data);
            const seq = store.logChange({
                orgId: ctx.orgId, entity, entityId: id, op: 'upsert',
                vehicleId: spec.logVehicleId(change, row),
                actorUserId: ctx.userId, actorRole: ctx.role, deviceId: change.deviceId,
                payload: row,
            });
            auditSync(ctx, `${entity}.update`, entity, id, before, row, change.deviceId);
            return { status: 'applied', seq, row };
        }

        // Nueva fila: datos completos con id del cliente.
        const createCap = spec.createCapability ?? spec.capability?.('upsert');
        if (!createCap || !can(ctx.role, createCap)) {
            throw new Error(`El rol "${ctx.role ?? 'desconocido'}" no puede crear ${entity}`);
        }
        const data = validate(spec.createSpec, change.data ?? {});
        const refError = spec.refs?.(ctx, data, null);
        if (refError) throw new Error(refError);
        const uniqueError = spec.uniqueChecks?.(ctx, change, null);
        if (uniqueError) throw new Error(uniqueError);
        const extraError = spec.extraCreateChecks?.(ctx, change);
        if (extraError) throw new Error(extraError);
        fillDefaults(ctx, data, null);

        const row = spec.create(ctx.store, ctx.orgId, { ...change, data }, ctx);
        const seq = store.logChange({
            orgId: ctx.orgId, entity, entityId: id, op: 'upsert',
            vehicleId: spec.logVehicleId(change, row),
            actorUserId: ctx.userId, actorRole: ctx.role, deviceId: change.deviceId,
            payload: row,
        });
        auditSync(ctx, `${entity}.create`, entity, id, null, row, change.deviceId);
        return { status: 'applied', seq, row };
    }

    /** El cambio ya está en change_log (applyChange); audit solo deja rastro. */
    const auditSync = (ctx, action, entity, entityId, before, after, deviceId) => {
        audit(ctx, action, entity, entityId, { before, after, changeLog: false });
        void deviceId;
    };

    // ------------------------------------------------------------ pull

    router.add('GET', '/sync/pull', { scope: 'org', capability: 'sync.pull' }, (ctx) => {
        const since = Math.max(0, Number(ctx.query.get('since')) || 0);
        const limit = Math.min(Math.max(1, Number(ctx.query.get('limit')) || 500), 500);
        const rows = store.getChangeLog(ctx.orgId, since, limit);

        let visible = rows;
        if (ctx.role === 'customer') {
            // Un cliente solo recibe cambios de sus propios vehículos.
            const own = ctx.store.getCustomerByUser(ctx.orgId, ctx.userId);
            const vehicleIds = own
                ? ctx.store.listVehicles(ctx.orgId, { customerId: own.id, limit: 200 }).items.map(v => v.id)
                : [];
            const ids = new Set(vehicleIds);
            visible = rows.filter(row => {
                if (row.vehicle_id && ids.has(row.vehicle_id)) return true;
                if (row.entity === 'vehicle' && row.payload_json) {
                    try { return ids.has(JSON.parse(row.payload_json).customerId); } catch { return false; }
                }
                return false;
            });
        }

        const items = visible.map(row => ({
            seq: row.seq,
            entity: row.entity,
            op: row.op,
            id: row.entity_id,
            data: row.payload_json ? JSON.parse(row.payload_json) : null,
            actor: row.actor_user_id,
            deviceId: row.device_id,
            at: row.created_at,
        }));
        // El cursor avanza hasta el último seq EXAMINADO (aunque se haya
        // filtrado para el rol), para no reescanear eternamente.
        const cursor = rows.length ? rows[rows.length - 1].seq : store.maxSeq(ctx.orgId);
        return { items, cursor, since };
    });

    // ------------------------------------------------------------ estado

    router.add('GET', '/sync/status', { scope: 'org', capability: 'sync.pull' }, (ctx) => ({
        cursor: store.maxSeq(ctx.orgId),
        schema: 3,
        time: new Date().toISOString(),
    }));
}

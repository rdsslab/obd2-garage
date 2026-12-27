/**
 * Libro del taller: combustible, gastos, planes y registros de mantenimiento
 * (docs §4.4 y §4.5), línea de tiempo unificada y métricas (docs §8.5).
 *
 * Convenciones: volumen en mililitros, dinero en centavos, distancias en
 * metros, fechas ISO UTC. Todo filtrado por org_id y deleted_at IS NULL.
 */
import { nowIso } from './db.js';
import { mapRow, buildAssignments, addMonths } from '../data-utils.js';

/** Llena una cláusula IN (?, ?, ...) con los ids dados. */
const inClause = (values) => (values.length ? `IN (${values.map(() => '?').join(', ')})` : 'IN (NULL)');

export function withBook(store, db) {
    const VEHICLE_OK = 'deleted_at IS NULL';

    // ---------------------------------------------------------------- lectura base

    const listCost = async (table, orderColumn, orgId, filters, booleans = []) => {
        const clauses = [`t.org_id = ?`, 't.deleted_at IS NULL'];
        const values = [String(orgId)];
        if (filters.vehicleId) { clauses.push('t.vehicle_id = ?'); values.push(String(filters.vehicleId)); }
        if (filters.vehicleIds) {
            clauses.push(`t.vehicle_id ${inClause(filters.vehicleIds)}`);
            values.push(...filters.vehicleIds.map(String));
        }
        if (filters.locationId) { clauses.push('v.home_location_id = ?'); values.push(String(filters.locationId)); }
        if (filters.from) { clauses.push(`t.${orderColumn} >= ?`); values.push(String(filters.from)); }
        if (filters.to) { clauses.push(`t.${orderColumn} <= ?`); values.push(String(filters.to)); }
        const where = clauses.join(' AND ');
        const rows = await db.prepare(`SELECT t.*, v.plate AS vehicle_plate, v.make AS vehicle_make, v.model AS vehicle_model
            FROM ${table} t
            JOIN vehicle v ON v.id = t.vehicle_id AND ${VEHICLE_OK.replace('deleted_at', 'v.deleted_at')}
            WHERE ${where}
            ORDER BY t.${orderColumn} DESC, t.id
            LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(filters.limit) || 50, 200), Math.max(0, Number(filters.offset) || 0));
        const result = { items: rows.map(r => mapRow(r, { booleans })) };
        if (filters.count) {
            result.total = Number((await db.prepare(
                `SELECT COUNT(*) AS n FROM ${table} t
                 JOIN vehicle v ON v.id = t.vehicle_id AND ${VEHICLE_OK.replace('deleted_at', 'v.deleted_at')}
                 WHERE ${where}`,
            ).get(...values)).n);
        }
        return result;
    };

    const costById = async (table, orgId, id, booleans = []) => await db.prepare(
        `SELECT * FROM ${table} WHERE id = ? AND org_id = ? AND deleted_at IS NULL`,
    ).get(String(id), String(orgId));

    const updateCost = async (table, orgId, id, fields, booleans = []) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return mapRow(await costById(table, orgId, id, booleans));
        values.push(nowIso(), id, orgId);
        await db.prepare(`UPDATE ${table} SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return mapRow(await costById(table, orgId, id, booleans));
    };

    const deleteCost = async (table, orgId, id) => {
        const before = await costById(table, orgId, id);
        if (!before) return null;
        await db.prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ?`)
            .run(nowIso(), nowIso(), id, orgId);
        return mapRow(before);
    };

    // ---------------------------------------------------------------- combustible

    store.getFuelEntry = async (orgId, id) => mapRow(await costById('fuel_entry', orgId, id), { booleans: ['is_full'] });

    store.listFuelEntries = async (orgId, filters = {}) =>
        await listCost('fuel_entry', 'filled_at', orgId, filters, ['is_full']);

    store.createFuelEntry = async ({
        id, orgId, vehicleId, filledAt, odometerM, volumeMl, totalCents, currency,
        fuelTypeId = null, isFull = false, station = null, notes = null,
        attachmentId = null, createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO fuel_entry
            (id, org_id, vehicle_id, filled_at, odometer_m, volume_ml, total_cents, currency,
             fuel_type_id, is_full, station, notes, attachment_id, created_by, created_at, updated_at, rev)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
            .run(id, orgId, vehicleId, filledAt, odometerM, volumeMl, totalCents, currency,
                fuelTypeId, isFull ? 1 : 0, station, notes, attachmentId, createdBy, at, at);
        return await store.getFuelEntry(orgId, id);
    };

    store.updateFuelEntry = async (orgId, id, fields) => await updateCost('fuel_entry', orgId, id, fields, ['is_full']);
    store.deleteFuelEntry = async (orgId, id) => await deleteCost('fuel_entry', orgId, id);

    // ---------------------------------------------------------------- gastos

    store.getExpense = async (orgId, id) => mapRow(await costById('expense', orgId, id));

    store.listExpenses = async (orgId, filters = {}) => await listCost('expense', 'incurred_at', orgId, filters);

    store.createExpense = async ({
        id, orgId, vehicleId, category, incurredAt, odometerM = null, amountCents,
        currency, vendor = null, notes = null, attachmentId = null, createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO expense
            (id, org_id, vehicle_id, category, incurred_at, odometer_m, amount_cents, currency,
             vendor, notes, attachment_id, created_by, created_at, updated_at, rev)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
            .run(id, orgId, vehicleId, category, incurredAt, odometerM, amountCents, currency,
                vendor, notes, attachmentId, createdBy, at, at);
        return await store.getExpense(orgId, id);
    };

    store.updateExpense = async (orgId, id, fields) => await updateCost('expense', orgId, id, fields);
    store.deleteExpense = async (orgId, id) => await deleteCost('expense', orgId, id);

    // ---------------------------------------------------------------- planes

    store.getMaintenancePlan = async (orgId, id) => mapRow(
        await db.prepare(`SELECT * FROM maintenance_plan WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .get(String(id), String(orgId)),
    );

    store.listMaintenancePlans = async (orgId, filters = {}) => {
        const clauses = ['p.org_id = ?', 'p.deleted_at IS NULL'];
        const values = [String(orgId)];
        if (filters.vehicleId) { clauses.push('p.vehicle_id = ?'); values.push(String(filters.vehicleId)); }
        if (filters.vehicleIds) {
            clauses.push(`p.vehicle_id ${inClause(filters.vehicleIds)}`);
            values.push(...filters.vehicleIds.map(String));
        }
        if (filters.activeOnly) clauses.push('p.active = 1');
        const rows = await db.prepare(`SELECT p.*, mt.name AS maintenance_type_name, v.plate AS vehicle_plate
            FROM maintenance_plan p
            LEFT JOIN maintenance_type mt ON mt.id = p.maintenance_type_id
            JOIN vehicle v ON v.id = p.vehicle_id AND ${VEHICLE_OK.replace('deleted_at', 'v.deleted_at')}
            WHERE ${clauses.join(' AND ')}
            ORDER BY p.updated_at DESC, p.id
            LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(filters.limit) || 50, 200), Math.max(0, Number(filters.offset) || 0));
        return rows.map(r => mapRow(r, { booleans: ['active'] }));
    };

    store.createMaintenancePlan = async ({
        id, orgId, vehicleId, maintenanceTypeId = null, intervalKm = null, intervalMonths = null,
        lastServiceM = null, lastServiceAt = null, nextDueM = null, nextDueAt = null,
        active = true, notes = null, createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO maintenance_plan
            (id, org_id, vehicle_id, maintenance_type_id, interval_km, interval_months,
             last_service_m, last_service_at, next_due_m, next_due_at, active, notes,
             created_by, created_at, updated_at, rev)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
            .run(id, orgId, vehicleId, maintenanceTypeId, intervalKm, intervalMonths,
                lastServiceM, lastServiceAt, nextDueM, nextDueAt, active ? 1 : 0, notes,
                createdBy, at, at);
        return await store.getMaintenancePlan(orgId, id);
    };

    store.updateMaintenancePlan = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values, { booleans: ['active'] });
        if (!assignments.length) return await store.getMaintenancePlan(orgId, id);
        values.push(nowIso(), id, orgId);
        await db.prepare(`UPDATE maintenance_plan SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return await store.getMaintenancePlan(orgId, id);
    };

    /** Desactivar (no borrar): conserva el historial (docs §8.5). */
    store.deactivateMaintenancePlan = async (orgId, id) => {
        const before = await store.getMaintenancePlan(orgId, id);
        if (!before) return null;
        return await store.updateMaintenancePlan(orgId, id, { active: false });
    };

    /** Tombstone de sincronización: la fila desaparece del pull. */
    store.softDeleteMaintenancePlan = async (orgId, id) => {
        const before = await store.getMaintenancePlan(orgId, id);
        if (!before) return null;
        await db.prepare(`UPDATE maintenance_plan SET deleted_at = ?, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(nowIso(), nowIso(), id, orgId);
        return before;
    };

    /**
     * Recalcula el plan tras registrar un servicio: último servicio y próxima
     * due date (el primero que se cumpla entre km y meses, docs §4.5).
     */
    store.applyRecordToPlan = async (orgId, planId, record) => {
        const plan = await store.getMaintenancePlan(orgId, planId);
        if (!plan) return null;
        const lastServiceM = record.odometerM ?? plan.lastServiceM;
        const patch = {
            lastServiceM,
            lastServiceAt: record.performedAt,
            nextDueM: plan.intervalKm != null && lastServiceM != null
                ? lastServiceM + plan.intervalKm
                : plan.nextDueM,
            nextDueAt: plan.intervalMonths != null
                ? addMonths(record.performedAt, plan.intervalMonths)
                : plan.nextDueAt,
        };
        return await store.updateMaintenancePlan(orgId, planId, patch);
    };

    // ---------------------------------------------------------------- registros

    store.getMaintenanceRecord = async (orgId, id) => mapRow(
        await db.prepare(`SELECT mr.*, mt.name AS maintenance_type_name, mt.code AS maintenance_type_code
            FROM maintenance_record mr
            LEFT JOIN maintenance_type mt ON mt.id = mr.maintenance_type_id
            WHERE mr.id = ? AND mr.org_id = ? AND mr.deleted_at IS NULL`)
            .get(String(id), String(orgId)),
    );

    store.listMaintenanceRecords = async (orgId, filters = {}) => {
        const clauses = ['mr.org_id = ?', 'mr.deleted_at IS NULL'];
        const values = [String(orgId)];
        if (filters.vehicleId) { clauses.push('mr.vehicle_id = ?'); values.push(String(filters.vehicleId)); }
        if (filters.vehicleIds) {
            clauses.push(`mr.vehicle_id ${inClause(filters.vehicleIds)}`);
            values.push(...filters.vehicleIds.map(String));
        }
        if (filters.from) { clauses.push('mr.performed_at >= ?'); values.push(String(filters.from)); }
        if (filters.to) { clauses.push('mr.performed_at <= ?'); values.push(String(filters.to)); }
        const rows = await db.prepare(`SELECT mr.*, mt.name AS maintenance_type_name, v.plate AS vehicle_plate
            FROM maintenance_record mr
            LEFT JOIN maintenance_type mt ON mt.id = mr.maintenance_type_id
            JOIN vehicle v ON v.id = mr.vehicle_id AND ${VEHICLE_OK.replace('deleted_at', 'v.deleted_at')}
            WHERE ${clauses.join(' AND ')}
            ORDER BY mr.performed_at DESC, mr.id
            LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(filters.limit) || 50, 200), Math.max(0, Number(filters.offset) || 0));
        const result = { items: rows.map(mapRow) };
        if (filters.count) {
            result.total = Number((await db.prepare(
                `SELECT COUNT(*) AS n FROM maintenance_record mr WHERE ${clauses.join(' AND ')}`,
            ).get(...values)).n);
        }
        return result;
    };

    store.createMaintenanceRecord = async ({
        id, orgId, vehicleId, planId = null, maintenanceTypeId = null, performedAt,
        odometerM = null, laborCents = null, partsCents = null, totalCents, currency,
        vendor = null, notes = null, attachmentId = null, createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO maintenance_record
            (id, org_id, vehicle_id, plan_id, maintenance_type_id, performed_at, odometer_m,
             labor_cents, parts_cents, total_cents, currency, vendor, notes, attachment_id,
             created_by, created_at, updated_at, rev)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
            .run(id, orgId, vehicleId, planId, maintenanceTypeId, performedAt, odometerM,
                laborCents, partsCents, totalCents, currency, vendor, notes, attachmentId,
                createdBy, at, at);
        return await store.getMaintenanceRecord(orgId, id);
    };

    store.updateMaintenanceRecord = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return await store.getMaintenanceRecord(orgId, id);
        values.push(nowIso(), id, orgId);
        await db.prepare(`UPDATE maintenance_record SET ${assignments.join(', ')}, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`)
            .run(...values);
        return await store.getMaintenanceRecord(orgId, id);
    };

    store.deleteMaintenanceRecord = async (orgId, id) => {
        const before = await costById('maintenance_record', orgId, id);
        if (!before) return null;
        await db.prepare(`UPDATE maintenance_record SET deleted_at = ?, updated_at = ?, rev = rev + 1
            WHERE id = ? AND org_id = ?`)
            .run(nowIso(), nowIso(), id, orgId);
        return mapRow(before);
    };

    // ---------------------------------------------------------------- línea de tiempo

    /** Historial unificado del vehículo (docs §8.5). */
    store.vehicleTimeline = async (orgId, vehicleId, { limit = 100 } = {}) => {
        const rows = await db.prepare(`
            SELECT * FROM (
                SELECT 'fuel' AS kind, f.id, f.filled_at AS occurred_at, f.odometer_m,
                       f.total_cents AS amount_cents, f.currency, f.volume_ml,
                       NULL AS label, f.station AS detail, f.created_by, f.created_at
                FROM fuel_entry f
                WHERE f.org_id = ? AND f.vehicle_id = ? AND f.deleted_at IS NULL
                UNION ALL
                SELECT 'expense', e.id, e.incurred_at, e.odometer_m, e.amount_cents, e.currency,
                       NULL, e.category, e.vendor, e.created_by, e.created_at
                FROM expense e
                WHERE e.org_id = ? AND e.vehicle_id = ? AND e.deleted_at IS NULL
                UNION ALL
                SELECT 'maintenance', mr.id, mr.performed_at, mr.odometer_m, mr.total_cents,
                       mr.currency, NULL, COALESCE(mt.name, 'Mantenimiento'), mr.vendor,
                       mr.created_by, mr.created_at
                FROM maintenance_record mr
                LEFT JOIN maintenance_type mt ON mt.id = mr.maintenance_type_id
                WHERE mr.org_id = ? AND mr.vehicle_id = ? AND mr.deleted_at IS NULL
            )
            ORDER BY occurred_at DESC, id
            LIMIT ?`).all(orgId, vehicleId, orgId, vehicleId, orgId, vehicleId,
            Math.min(Number(limit) || 100, 500));
        return rows.map(mapRow);
    };

    // ---------------------------------------------------------------- métricas

    /**
     * Métricas del vehículo: costos por moneda, consumo con llenados completos
     * (la corrección de parciales se calcula al leer, docs §4.4) y próximos
     * servicios. `lookaheadKm`/`lookaheadDays` para el aviso de vencimiento.
     */
    store.vehicleMetrics = async (orgId, vehicleId, { lookaheadKm = 1000, lookaheadDays = 30, now = new Date() } = {}) => {
        const vehicle = await store.getVehicle(orgId, vehicleId);
        if (!vehicle) return null;

        const fuelRows = await db.prepare(`SELECT filled_at, odometer_m, volume_ml, total_cents, currency, is_full
            FROM fuel_entry
            WHERE org_id = ? AND vehicle_id = ? AND deleted_at IS NULL
            ORDER BY filled_at, odometer_m, id LIMIT 5000`).all(orgId, vehicleId);

        const sumMoney = (rows, pick) => {
            const byCurrency = new Map();
            for (const row of rows) {
                const key = row.currency ?? '—';
                const current = byCurrency.get(key) ?? 0;
                byCurrency.set(key, current + Number(pick(row) ?? 0));
            }
            return byCurrency;
        };
        const fuelByCurrency = sumMoney(fuelRows, r => r.total_cents);
        const expenses = await db.prepare(`SELECT amount_cents, currency FROM expense
            WHERE org_id = ? AND vehicle_id = ? AND deleted_at IS NULL`).all(orgId, vehicleId);
        const maintenance = await db.prepare(`SELECT total_cents, currency FROM maintenance_record
            WHERE org_id = ? AND vehicle_id = ? AND deleted_at IS NULL`).all(orgId, vehicleId);
        const expenseByCurrency = sumMoney(expenses, r => r.amount_cents);
        const maintenanceByCurrency = sumMoney(maintenance, r => r.total_cents);

        const currencies = new Set([...fuelByCurrency.keys(), ...expenseByCurrency.keys(), ...maintenanceByCurrency.keys()]);
        const totals = [...currencies].sort().map(currency => {
            const fuelCents = fuelByCurrency.get(currency) ?? 0;
            const expenseCents = expenseByCurrency.get(currency) ?? 0;
            const maintenanceCents = maintenanceByCurrency.get(currency) ?? 0;
            return { currency, fuelCents, expenseCents, maintenanceCents, totalCents: fuelCents + expenseCents + maintenanceCents };
        });

        // Consumo: tramos entre llenados completos; el primer llenado sirve
        // solo de referencia (docs: la corrección se calcula al leer).
        const fulls = fuelRows.filter(r => r.is_full === 1);
        let consumption = null;
        if (fulls.length >= 2) {
            const first = fulls[0];
            const last = fulls[fulls.length - 1];
            const distanceM = Number(last.odometer_m) - Number(first.odometer_m);
            const litersAfterFirst = fuelRows
                .filter(r => r.filled_at > first.filled_at
                    || (r.filled_at === first.filled_at && Number(r.odometer_m) > Number(first.odometer_m)))
                .reduce((sum, r) => sum + Number(r.volume_ml), 0) / 1000;
            if (distanceM > 0 && litersAfterFirst > 0) {
                consumption = {
                    distanceM,
                    liters: Number(litersAfterFirst.toFixed(3)),
                    litersPer100km: Number((litersAfterFirst / (distanceM / 1000) * 100).toFixed(2)),
                };
            }
        }

        const nowMs = now.getTime();
        const horizonMs = nowMs + lookaheadDays * 24 * 3600 * 1000;
        const plans = await store.listMaintenancePlans(orgId, { vehicleId, activeOnly: true, limit: 200 });
        const upcoming = plans.filter(plan => {
            if (plan.nextDueM != null && vehicle.odometerCurrentM != null
                && plan.nextDueM <= vehicle.odometerCurrentM + lookaheadKm) return true;
            if (plan.nextDueAt != null) {
                const due = Date.parse(plan.nextDueAt);
                if (Number.isFinite(due) && due <= horizonMs) return true;
            }
            return false;
        });

        return {
            totals,
            fuel: {
                count: fuelRows.length,
                fullFillups: fulls.length,
                volumeMl: fuelRows.reduce((sum, r) => sum + Number(r.volume_ml ?? 0), 0),
                consumption,
            },
            expenseCount: expenses.length,
            maintenanceCount: maintenance.length,
            upcoming,
        };
    };

    // Cost report grouped by period (month/year)
    store.vehicleCostReport = async (orgId, vehicleId, { group = 'month', from = null, to = null } = {}) => {
        const vehicle = await store.getVehicle(orgId, vehicleId);
        if (!vehicle) return null;

        const dateFilter = [];
        const params = [orgId, vehicleId];
        if (from) { dateFilter.push(`date(?) <= date(COALESCE(filled_at, incurred_at, performed_at))`); params.push(from.toISOString().slice(0, 10)); }
        if (to) { dateFilter.push(`date(COALESCE(filled_at, incurred_at, performed_at)) <= date(?)`); params.push(to.toISOString().slice(0, 10)); }
        const whereDate = dateFilter.length ? `AND ${dateFilter.join(' AND ')}` : '';

        const periodExpr = group === 'year' ? `strftime('%Y', COALESCE(filled_at, incurred_at, performed_at))`
            : `strftime('%Y-%m', COALESCE(filled_at, incurred_at, performed_at))`;

        // Fuel
        const fuel = await db.prepare(`
            SELECT ${periodExpr} AS period, currency,
                   SUM(total_cents) AS total_cents,
                   SUM(volume_ml) AS volume_ml,
                   COUNT(*) AS count
            FROM fuel_entry
            WHERE org_id = ? AND vehicle_id = ? AND deleted_at IS NULL ${whereDate}
            GROUP BY period, currency
        `).all(...params);

        // Expenses
        const expenses = await db.prepare(`
            SELECT ${periodExpr} AS period, currency,
                   SUM(amount_cents) AS total_cents,
                   COUNT(*) AS count
            FROM expense
            WHERE org_id = ? AND vehicle_id = ? AND deleted_at IS NULL ${whereDate}
            GROUP BY period, currency
        `).all(...params);

        // Maintenance records
        const maintenance = await db.prepare(`
            SELECT ${periodExpr} AS period, currency,
                   SUM(total_cents) AS total_cents,
                   COUNT(*) AS count
            FROM maintenance_record
            WHERE org_id = ? AND vehicle_id = ? AND deleted_at IS NULL ${whereDate}
            GROUP BY period, currency
        `).all(...params);

        // Merge by period + currency
        const byPeriod = new Map();
        const add = (rows, type) => {
            for (const r of rows) {
                const key = `${r.period}|${r.currency ?? '—'}`;
                const entry = byPeriod.get(key) || { period: r.period, currency: r.currency ?? '—', fuel: 0, expense: 0, maintenance: 0, fuelCount: 0, expenseCount: 0, maintenanceCount: 0 };
                entry[`${type}Count`] = Number(r.count);
                entry[type] = Number(r.total_cents);
                if (type === 'fuel') entry.volumeMl = Number(r.volume_ml ?? 0);
                byPeriod.set(key, entry);
            }
        };
        add(fuel, 'fuel');
        add(expenses, 'expense');
        add(maintenance, 'maintenance');

        // Sort periods
        const periods = [...byPeriod.values()].sort((a, b) => (a.period > b.period ? 1 : -1));
        for (const p of periods) {
            p.total = (p.fuel || 0) + (p.expense || 0) + (p.maintenance || 0);
        }

        return { vehicleId, group, from: from?.toISOString().slice(0, 10) ?? null, to: to?.toISOString().slice(0, 10) ?? null, periods };
    };

    // Purga de datos de negocio por rango de fechas (docs §4.9, §8.5)
    // Tablas: fuel_entry, expense, maintenance_record, maintenance_plan,
    // dtc_event, anomaly, recording, recording_chunk, attachment, reminder, notification.
    // NOTA: vehicle y customer NO se purgan aquí (solo archive/soft-delete).
    store.purgeBusinessData = async (orgId, { from = null, to = null, batchSize = 1000, dryRun = false } = {}) => {
        const batch = Math.max(1, Math.min(Number(batchSize) || 1000, 10_000));
        const dateClause = [];
        const dateValues = [];
        if (from) { dateClause.push('date(?) <= date(COALESCE(filled_at, incurred_at, performed_at, created_at, read_at, detected_at, started_at, created_at))'); dateValues.push(String(from).slice(0, 10)); }
        if (to) { dateClause.push('date(COALESCE(filled_at, incurred_at, performed_at, created_at, read_at, detected_at, started_at, created_at)) <= date(?)'); dateValues.push(String(to).slice(0, 10)); }
        const whereDate = dateClause.length ? `AND ${dateClause.join(' AND ')}` : '';

        const purgeTable = async (table, dateCol, extraWhere = '') => {
            const where = `org_id = ? ${whereDate} ${extraWhere}`.trim();
            const vals = [String(orgId), ...dateValues];
            if (dryRun) {
                return Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...vals)).n);
            }
            let total = 0;
            for (;;) {
                const ids = (await db.prepare(`SELECT id FROM ${table} WHERE ${where} LIMIT ?`).all(...vals, batch)).map(r => r.id);
                if (!ids.length) break;
                const marks = ids.map(() => '?').join(',');
                await db.prepare(`DELETE FROM ${table} WHERE id IN (${marks})`).run(...ids);
                total += ids.length;
                if (ids.length < batch) break;
            }
            return total;
        };

        // fuel_entry: usa filled_at
        const fuel = await purgeTable('fuel_entry', 'filled_at');

        // expense: usa incurred_at
        const expense = await purgeTable('expense', 'incurred_at');

        // maintenance_record: usa performed_at
        const maintenanceRecord = await purgeTable('maintenance_record', 'performed_at');

        // maintenance_plan: usa created_at (los planes son configuración, se purgan si están inactivos y viejos)
        const maintenancePlan = await purgeTable('maintenance_plan', 'created_at', 'AND active = 0');

        // dtc_event: usa read_at
        const dtcEvent = await purgeTable('dtc_event', 'read_at');

        // anomaly: usa detected_at
        const anomaly = await purgeTable('anomaly', 'detected_at');

        // recording: usa started_at (y sus chunks en cascada)
        const recording = await purgeTable('recording', 'started_at');

        // recording_chunk: se purga por recording_id (cascada manual si no hay FK ON DELETE CASCADE)
        if (!dryRun) {
            const recIds = (await db.prepare(`SELECT id FROM recording WHERE org_id = ? ${whereDate}`).all(String(orgId), ...dateValues)).map(r => r.id);
            if (recIds.length) {
                const marks = recIds.map(() => '?').join(',');
                await db.prepare(`DELETE FROM recording_chunk WHERE recording_id IN (${marks})`).run(...recIds);
            }
        }

        // attachment: usa created_at
        const attachment = await purgeTable('attachment', 'created_at');

        // reminder: usa due_at o created_at
        const reminder = await purgeTable('reminder', 'due_at');

        // notification: usa created_at (solo las de esta org, las globales no)
        const notification = await purgeTable('notification', 'created_at', 'AND org_id IS NOT NULL');

        return { fuel, expense, maintenanceRecord, maintenancePlan, dtcEvent, anomaly, recording, attachment, reminder, notification };
    };
}

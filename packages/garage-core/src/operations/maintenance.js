/**
 * Operaciones de mantenimiento de la base del taller:
 *
 *  - `dbInit`: migraciones idempotentes + seed opcional de datos de prueba.
 *  - `seedDemo`: datos demo para evaluaciones e2e (organización, miembros,
 *    vehículos, libro, diagnóstico, recordatorios y notificaciones).
 *
 * Ambas están protegidas con `X-Garage-Job-Token` cuando la AppVar
 * `GARAGE_JOB_TOKEN` está definida.
 */
import { uuidv7 } from '@obd2/shop-core';
import { HttpError } from '../errors.js';
import { garageConfig } from '../runtime/config.js';
import { withDatabase } from '../runtime/database.js';
import { migrate, schemaVersion, nowIso } from '../db/index.js';
import { createStore } from '../app/index.js';
import { hashPassword } from '../auth.js';

const assertJobToken = (request, config) => {
    if (!config.jobToken) return;
    const headers = request?.headers ?? {};
    const provided = headers['x-garage-job-token'] ?? headers['X-Garage-Job-Token'] ?? null;
    if (provided !== config.jobToken) {
        throw new HttpError(403, 'GARAGE_JOB_FORBIDDEN', 'Token de instalación inválido');
    }
};

/** Migraciones + esquema al día. Idempotente: seguro de repetir. */
export async function dbInit({ request, vars, sequelize }) {
    const config = garageConfig(vars);
    assertJobToken(request, config);
    const seed = request?.body?.seed === true
        || String(request?.query?.seed ?? '') === '1'
        || String(vars?.GARAGE_SEED_DEMO ?? vars?.['$_VAR_GARAGE_SEED_DEMO'] ?? '') === 'true';
    return withDatabase(sequelize, config, async (db) => {
        const schema = await migrate(db);
        const out = { ok: true, schema };
        if (seed) out.seed = await seedDemo({ request, vars, sequelize });
        return out;
    });
}

const daysFromNow = (days) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();

/**
 * Datos de prueba para e2e. Idempotente: si la organización demo ya existe
 * (slug `taller-demo`) no vuelve a crear nada.
 *
 * Credenciales devueltas: `demo@taller.local` / `Taller2026!` (owner).
 */
export async function seedDemo({ request, vars, sequelize }) {
    const config = garageConfig(vars);
    assertJobToken(request, config);

    return withDatabase(sequelize, config, async (db) => {
        await migrate(db);
        const store = createStore(db);

        const existing = await store.getOrgBySlug('taller-demo');
        if (existing) {
            return { ok: true, skipped: true, orgId: existing.id, reason: 'la organización demo ya existe' };
        }

        const orgId = uuidv7();
        const at = nowIso();
        const password = 'Taller2026!';
        const passwordHash = hashPassword(password);

        const result = await db.transaction(async () => {
            const owner = await store.createUser({
                id: uuidv7(), email: 'demo@taller.local', passwordHash, name: 'Demo Owner',
            });
            const org = await store.createOrg({
                id: orgId, name: 'Taller Demo', slug: 'taller-demo',
                planCode: 'pro', timezone: 'America/Caracas', currency: 'USD', units: 'metric',
            });
            await store.createMembership({ id: uuidv7(), orgId, userId: owner.id, role: 'owner' });
            await store.writeAudit({
                id: uuidv7(), orgId, actorUserId: owner.id, actorRole: 'owner',
                action: 'org.create', entity: 'organization', entityId: orgId,
                after: { name: org.name, slug: org.slug, planCode: org.planCode, seed: true },
            });

            // ---------------------------------------------------------------- sedes
            const main = await store.createLocation({
                id: uuidv7(), orgId, name: 'Sede Central',
                address: 'Av. Principal 123', phone: '+58 212 555 0001', timezone: 'America/Caracas',
            });
            const branch = await store.createLocation({
                id: uuidv7(), orgId, name: 'Sede Sur',
                address: 'Calle 45 #2-10', phone: '+58 212 555 0002', timezone: 'America/Caracas',
            });

            // -------------------------------------------------------------- miembros
            const members = [];
            for (const [email, name, role] of [
                ['admin@taller.local', 'Ana Administradora', 'admin'],
                ['tecnico@taller.local', 'Mario Técnico', 'technician'],
                ['recepcion@taller.local', 'Lucía Recepción', 'reception'],
            ]) {
                const user = await store.createUser({ id: uuidv7(), email, passwordHash, name });
                const membership = await store.createMembership({
                    id: uuidv7(), orgId, userId: user.id, role, homeLocationId: main.id,
                });
                members.push({ email, name, role, userId: user.id, membershipId: membership.id });
            }

            // ------------------------------------------------------------- clientes
            const customers = [];
            for (const [name, phone, email] of [
                ['Carlos Pérez', '+58 414 111 2233', 'car@example.com'],
                ['María López', '+58 424 333 4455', 'maria@example.com'],
                ['Transportes Sur C.A.', '+58 212 777 8899', 'flota@example.com'],
            ]) {
                customers.push(await store.createCustomer({
                    id: uuidv7(), orgId, name, phone, email, notes: 'Cliente de prueba e2e',
                }));
            }
            const customerUser = await store.createUser({
                id: uuidv7(), email: 'cliente@taller.local', passwordHash, name: 'Cliente Demo',
            });
            await store.createMembership({
                id: uuidv7(), orgId, userId: customerUser.id, role: 'customer',
            });
            const customerRecord = await store.createCustomer({
                id: uuidv7(), orgId, name: 'Cliente Demo', phone: '+58 412 000 1122',
                email: 'cliente@taller.local', userId: customerUser.id,
            });

            // ------------------------------------------------------------- vehículos
            const vehicles = [];
            const FUEL_IDS = {
                gasoline: '00000000-0000-7000-8000-000000000001',
                diesel: '00000000-0000-7000-8000-000000000002',
                hybrid: '00000000-0000-7000-8000-000000000006',
            };
            for (const [plate, make, model, year, customerId, locationId, odometer, vin, fuel] of [
                ['AB123CD', 'Toyota', 'Corolla', 2018, customers[0].id, main.id, 118_400, '1HGBH41JXMN109186', 'gasoline'],
                ['EZ456FG', 'Chevrolet', 'Aveo', 2014, customers[1].id, main.id, 204_150, 'KL4CJESB9BB590123', 'gasoline'],
                ['GH789IJ', 'Renault', 'Duster', 2021, customers[2].id, branch.id, 43_900, '93YKR4A1234567890', 'diesel'],
                ['KL321MN', 'BYD', 'Song Plus', 2023, customerRecord.id, branch.id, 12_300, 'LGXCE4CB1P0000456', 'hybrid'],
            ]) {
                vehicles.push(await store.createVehicle({
                    id: uuidv7(), orgId, homeLocationId: locationId, customerId,
                    vin, plate, make, model, year,
                    engine: year >= 2020 ? 'Eficiente' : 'Estándar',
                    color: 'Gris', fuelTypeId: FUEL_IDS[fuel], tankCapacityMl: 50_000,
                    odometerInitialM: Math.max(0, odometer - 20_000), odometerCurrentM: odometer,
                    currency: 'USD', units: 'metric', status: 'active',
                    notes: 'Vehículo de prueba e2e', createdBy: owner.id,
                }));
            }

            // ------------------------------------------- libro: combustible y gastos
            for (const [index, vehicle] of vehicles.entries()) {
                await store.createFuelEntry({
                    id: uuidv7(), orgId, vehicleId: vehicle.id,
                    filledAt: daysFromNow(-(30 - index * 5)),
                    odometerM: vehicle.odometerCurrentM - 3_000 + index * 250,
                    volumeMl: 42_000 + index * 1_500, totalCents: 4_500 + index * 350,
                    currency: 'USD', fuelTypeId: null, isFull: true,
                    station: `Estación ${index + 1}`, notes: 'Carga de prueba',
                    createdBy: owner.id,
                });
                await store.createExpense({
                    id: uuidv7(), orgId, vehicleId: vehicle.id,
                    category: index % 2 === 0 ? 'repuestos' : 'servicio',
                    incurredAt: daysFromNow(-(20 - index * 4)),
                    odometerM: vehicle.odometerCurrentM - 1_000,
                    amountCents: 2_500 + index * 900, currency: 'USD',
                    vendor: 'Repuestos Demo', notes: 'Gasto de prueba', createdBy: owner.id,
                });
            }

            // -------------------------------------- libro: planes y mantenimientos
            const oilType = '00000000-0000-7000-8000-000000000011';
            const brakesType = '00000000-0000-7000-8000-000000000016';
            for (const [index, vehicle] of vehicles.entries()) {
                const plan = await store.createMaintenancePlan({
                    id: uuidv7(), orgId, vehicleId: vehicle.id,
                    maintenanceTypeId: index % 2 === 0 ? oilType : brakesType,
                    intervalKm: 10_000, intervalMonths: 6,
                    lastServiceM: vehicle.odometerCurrentM - 4_000,
                    lastServiceAt: daysFromNow(-60),
                    nextDueM: vehicle.odometerCurrentM + 6_000,
                    nextDueAt: daysFromNow(45),
                    active: true, notes: 'Plan de prueba', createdBy: owner.id,
                });
                await store.createMaintenanceRecord({
                    id: uuidv7(), orgId, vehicleId: vehicle.id, planId: plan.id,
                    maintenanceTypeId: plan.maintenanceTypeId,
                    performedAt: daysFromNow(-60),
                    odometerM: vehicle.odometerCurrentM - 4_000,
                    laborCents: 2_000, partsCents: 3_500, totalCents: 5_500,
                    currency: 'USD', vendor: 'Taller Demo', notes: 'Registro de prueba',
                    createdBy: owner.id,
                });
                await store.createReminder({
                    id: uuidv7(), orgId, vehicleId: vehicle.id, kind: 'maintenance',
                    dueAt: daysFromNow(30 + index * 7), dueM: vehicle.odometerCurrentM + 5_000,
                    channel: 'in_app', status: 'pending', createdBy: owner.id,
                });
            }

            // ---------------------------------------------------------- diagnóstico
            await store.createDtcEvent({
                id: uuidv7(), orgId, vehicleId: vehicles[1].id,
                readAt: daysFromNow(-3), source: 'shop',
                codes: [{ code: 'P0420', status: 'confirmed', description: 'Catalizador efficiency below threshold' }],
                milStatus: 'on', cleared: false, notes: 'DTC de prueba', createdBy: owner.id,
            });
            await store.createAnomaly({
                id: uuidv7(), orgId, vehicleId: vehicles[1].id,
                detectedAt: daysFromNow(-3), kind: 'rpm_spike', severity: 'warning',
                payload: { rpm: 4200, speedKmh: 60 }, status: 'open', createdBy: owner.id,
            });

            // ------------------------------------------------- suscripción y correo
            await store.createSubscription({
                id: uuidv7(), orgId, planCode: 'pro', status: 'active', provider: 'local',
            });
            await store.createNotification({
                id: uuidv7(), orgId, toEmail: 'demo@taller.local',
                template: 'welcome', payload: { orgName: org.name, seed: true },
                status: 'queued', nextAttemptAt: at,
            });

            return {
                orgId,
                ownerEmail: owner.email,
                password,
                locations: [main.id, branch.id],
                members: members.map((m) => ({ ...m, password })),
                customers: customers.map((c) => c.id).concat(customerRecord.id),
                vehicles: vehicles.map((v) => ({ id: v.id, plate: v.plate, vin: v.vin })),
                customerEmail: customerUser.email,
            };
        });

        return { ok: true, ...result };
    });
}

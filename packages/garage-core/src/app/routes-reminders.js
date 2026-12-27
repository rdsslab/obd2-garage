/**
 * Recordatorios de mantenimiento (docs §8.8): próximos servicios por km o fecha.
 *
 * Endpoints para listar, crear, actualizar (ack/snooze) y cancelar.
 * Filtros por vehículo, tipo, estado y fechas.
 */
import { uuidv7 } from '@obd2/shop-core';
import { forbidden, notFound, badRequest } from '../errors.js';
import { transaction } from './db.js';
import { readableVehicle, vehicleListFilters } from '../access.js';

const KINDS = new Set(['maintenance', 'inspection', 'insurance', 'other']);
const CHANNELS = new Set(['in_app', 'email']);
const STATUSES = new Set(['pending', 'sent', 'ack', 'cancelled']);

const pageParams = (query) => ({
    limit: Math.min(Math.max(1, Number(query.get('limit')) || 50), 200),
    offset: Math.max(0, Number(query.get('offset')) || 0),
});

const normalizeKind = (value) => {
    const k = String(value ?? 'maintenance').trim().toLowerCase();
    if (!KINDS.has(k)) throw badRequest('kind inválido', { kind: [...KINDS].join('|') });
    return k;
};

const normalizeChannel = (value) => {
    const c = String(value ?? 'in_app').trim().toLowerCase();
    if (!CHANNELS.has(c)) throw badRequest('channel inválido', { channel: [...CHANNELS].join('|') });
    return c;
};

const normalizeStatus = (value) => {
    const s = String(value ?? 'pending').trim().toLowerCase();
    if (!STATUSES.has(s)) throw badRequest('status inválido', { status: [...STATUSES].join('|') });
    return s;
};

const validateDate = (value, field) => {
    if (value == null || value === '') return null;
    const time = Date.parse(value);
    if (!Number.isFinite(time)) throw badRequest(`${field} debe ser fecha ISO`, { [field]: 'fecha' });
    return new Date(time).toISOString();
};

const validateDueM = (value) => {
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 100_000_000) throw badRequest('due_m debe ser entero 0..100000000', { due_m: 'entero' });
    return n;
};

export function registerReminderRoutes(router, { store, db, audit }) {
    // LISTAR
    router.add('GET', '/reminders', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const filters = await vehicleListFilters(store, ctx, pageParams(ctx.query));
        if (ctx.query.get('kind')) filters.kind = ctx.query.get('kind');
        if (ctx.query.get('status')) filters.status = ctx.query.get('status');
        if (ctx.query.get('from')) filters.from = ctx.query.get('from');
        if (ctx.query.get('to')) filters.to = ctx.query.get('to');
        return { items: await store.listReminders(ctx.orgId, filters) };
    });

    // OBTENER UNO
    router.add('GET', '/reminders/:id', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => {
        const reminder = await store.getReminder(ctx.orgId, ctx.params.id);
        if (!reminder) throw notFound('Recordatorio no encontrado');
        await readableVehicle(store, ctx, reminder.vehicleId);
        return { reminder };
    });

    // CREAR
    router.add('POST', '/reminders', { scope: 'org', capability: 'vehicle.write' }, async (ctx) => (
        await transaction(db, async () => {
            const body = ctx.body ?? {};
            const vehicleId = body.vehicleId;
            if (!vehicleId) throw badRequest('vehicleId es obligatorio', { vehicleId: 'requerido' });
            await readableVehicle(store, ctx, vehicleId);

            const kind = normalizeKind(body.kind);
            const channel = normalizeChannel(body.channel);
            const status = normalizeStatus(body.status);
            const dueAt = validateDate(body.dueAt, 'dueAt');
            const dueM = validateDueM(body.dueM);

            if (!dueAt && dueM == null) {
                throw badRequest('dueAt o dueM es obligatorio', { dueAt: 'requerido', dueM: 'requerido' });
            }

            const reminder = await store.createReminder({
                id: uuidv7(),
                orgId: ctx.orgId,
                vehicleId,
                kind,
                dueAt,
                dueM,
                channel,
                status,
                createdBy: ctx.userId,
            });
            await audit(ctx, 'reminder.create', 'reminder', reminder.id, { after: reminder });
            return { reminder };
        })
    ));

    // ACTUALIZAR (ack, snooze, cambiar fecha/canal)
    router.add('PATCH', '/reminders/:id', { scope: 'org', capability: 'vehicle.write' }, async (ctx) => (
        await transaction(db, async () => {
            const reminder = await store.getReminder(ctx.orgId, ctx.params.id);
            if (!reminder) throw notFound('Recordatorio no encontrado');
            await readableVehicle(store, ctx, reminder.vehicleId);

            const body = ctx.body ?? {};
            const updates = {};
            if (body.dueAt !== undefined) updates.dueAt = validateDate(body.dueAt, 'dueAt');
            if (body.dueM !== undefined) updates.dueM = validateDueM(body.dueM);
            if (body.kind !== undefined) updates.kind = normalizeKind(body.kind);
            if (body.channel !== undefined) updates.channel = normalizeChannel(body.channel);
            if (body.status !== undefined) updates.status = normalizeStatus(body.status);

            const updated = await store.updateReminder(ctx.orgId, reminder.id, updates);
            await audit(ctx, 'reminder.update', 'reminder', reminder.id, { before: reminder, after: updated });
            return { reminder: updated };
        })
    ));

    // ACK (marcar como reconocido)
    router.add('POST', '/reminders/:id/ack', { scope: 'org', capability: 'vehicle.read' }, async (ctx) => (
        await transaction(db, async () => {
            const reminder = await store.getReminder(ctx.orgId, ctx.params.id);
            if (!reminder) throw notFound('Recordatorio no encontrado');
            await readableVehicle(store, ctx, reminder.vehicleId);

            const updated = await store.acknowledgeReminder(ctx.orgId, reminder.id);
            await audit(ctx, 'reminder.ack', 'reminder', reminder.id, { before: reminder, after: updated });
            return { reminder: updated };
        })
    ));

    // CANCELAR
    router.add('POST', '/reminders/:id/cancel', { scope: 'org', capability: 'vehicle.write' }, async (ctx) => (
        await transaction(db, async () => {
            const reminder = await store.getReminder(ctx.orgId, ctx.params.id);
            if (!reminder) throw notFound('Recordatorio no encontrado');
            await readableVehicle(store, ctx, reminder.vehicleId);

            const updated = await store.cancelReminder(ctx.orgId, reminder.id);
            await audit(ctx, 'reminder.cancel', 'reminder', reminder.id, { before: reminder, after: updated });
            return { reminder: updated };
        })
    ));
}
/**
 * Diagnóstico, anomalías y grabaciones (docs §8.6).
 *
 * Dos audiencias en las mismas rutas:
 * - Personal del taller (JWT normal): aplican la matriz de roles, el filtro
 *   por organización y, para `customer`, solo sus vehículos.
 * - PWA personal emparejada (JWT de vínculo): solo SU vehículo y solo si el
 *   consentimiento (`permissions_json`) autoriza `dtc` o `recordings`.
 *
 * Los bloques se guardan con `size_bytes` y `sha256` calculados en el
 * servidor (no se confía en los del cliente) y son idempotentes por `seq`.
 */
import { byteLength } from '../bytes.js';
import {
    uuidv7,
} from '@obd2/shop-core';
import { notFound, badRequest, conflict } from '../errors.js';
import { transaction } from './db.js';
import {
    isLink, readableVehicle, assertLinkVehicleBody, assertLinkPermission, vehicleListFilters,
} from '../access.js';

const MAX_CODES = 200;
const MAX_CHUNK_BYTES = 4 * 1024 * 1024; // el cuerpo completo admite hasta 8 MB (adjuntos)
const SEVERITIES = Object.freeze(['info', 'warning', 'critical']);
const ANOMALY_STATUSES = Object.freeze(['open', 'acknowledged', 'closed']);
const DAY_MS = 24 * 3600 * 1000;

const iso = (value, field, { fallback = null } = {}) => {
    if (value == null || value === '') return fallback;
    const time = Date.parse(value);
    if (!Number.isFinite(time)) throw badRequest(`${field} debe ser una fecha ISO`, { [field]: 'fecha' });
    return new Date(time).toISOString();
};

const text = (value, field, max = 2000) => {
    if (value == null || value === '') return null;
    if (typeof value !== 'string') throw badRequest(`${field} debe ser texto`, { [field]: 'texto' });
    const trimmed = value.trim();
    if (trimmed.length > max) throw badRequest(`${field} supera ${max} caracteres`, { [field]: 'largo' });
    return trimmed || null;
};

const pageParams = (query) => ({
    limit: Math.min(Math.max(1, Number(query.get('limit')) || 50), 200),
    offset: Math.max(0, Number(query.get('offset')) || 0),
});

/** Si la lista pide un vehículo, se valida el acceso antes de filtrar. */
const assertListVehicle = async (store, ctx) => {
    const requested = ctx.query.get('vehicle');
    if (requested) await readableVehicle(store, ctx, requested);
};

/** Filtros de lista compartidos, con el filtro de customer por vehículos. */
async function listFilters(store, ctx) {
    const { limit, offset } = pageParams(ctx.query);
    return await vehicleListFilters(store, ctx, { limit, offset });
}

export function registerDiagnosticsRoutes(router, { store, db, audit }) {
    // ------------------------------------------------------------- DTC

    router.add('GET', '/dtc-events', { scope: 'any', capability: 'vehicle.read' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'dtc');
        await assertListVehicle(store, ctx);
        return { items: await store.listDtcEvents(ctx.orgId, await listFilters(store, ctx)) };
    });

    router.add('POST', '/dtc-events', { scope: 'any', capability: 'dtc.write' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'dtc');
        assertLinkVehicleBody(ctx);
        const body = ctx.body ?? {};
        const vehicleId = isLink(ctx) ? ctx.vehicleId : body.vehicleId;
        if (!vehicleId) throw badRequest('vehicleId es obligatorio', { vehicleId: 'requerido' });
        await readableVehicle(store, ctx, vehicleId);

        const codes = body.codes ?? [];
        if (!Array.isArray(codes) || codes.length > MAX_CODES) {
            throw badRequest(`codes debe ser una lista de hasta ${MAX_CODES} códigos`, { codes: 'lista' });
        }
        const normalized = codes.map((code) => {
            if (typeof code === 'string') return code.trim().toUpperCase().slice(0, 20);
            if (code && typeof code === 'object' && typeof code.code === 'string') {
                return {
                    code: code.code.trim().toUpperCase().slice(0, 20),
                    status: code.status == null ? null : String(code.status).slice(0, 40),
                };
            }
            throw badRequest('Cada código debe ser texto o { code, status }', { codes: 'formato' });
        });
        const freezeFrame = body.freezeFrame ?? null;
        if (freezeFrame != null && typeof freezeFrame !== 'object') {
            throw badRequest('freezeFrame debe ser un objeto', { freezeFrame: 'objeto' });
        }

        const event = await transaction(db, async () => {
            const created = await store.createDtcEvent({
                id: uuidv7(),
                orgId: ctx.orgId,
                vehicleId,
                readAt: iso(body.readAt, 'readAt', { fallback: new Date().toISOString() }),
                source: isLink(ctx) ? 'personal' : 'shop',
                codes: normalized,
                milStatus: ['on', 'off'].includes(body.milStatus) ? body.milStatus : null,
                freezeFrame,
                cleared: body.cleared === true,
                notes: text(body.notes, 'notes'),
                createdBy: ctx.userId,
            });
            await audit(ctx, 'dtc_event.create', 'dtc_event', created.id, {
                after: { vehicleId, readAt: created.readAt, count: normalized.length, cleared: created.cleared },
                changeLog: false,
            });
            return created;
        });
        return { event };
    });

    // -------------------------------------------------------- anomalías

    router.add('GET', '/anomalies', { scope: 'any', capability: 'vehicle.read' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'dtc', 'recordings');
        await assertListVehicle(store, ctx);
        const filters = await listFilters(store, ctx);
        filters.status = ctx.query.get('status');
        filters.severity = ctx.query.get('severity');
        if (filters.status && !ANOMALY_STATUSES.includes(filters.status)) {
            throw badRequest('Estado de anomalía desconocido', { status: ANOMALY_STATUSES.join('|') });
        }
        return { items: await store.listAnomalies(ctx.orgId, filters) };
    });

    router.add('POST', '/anomalies', { scope: 'any', capability: 'dtc.write' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'dtc', 'recordings');
        assertLinkVehicleBody(ctx);
        const body = ctx.body ?? {};
        const vehicleId = isLink(ctx) ? ctx.vehicleId : body.vehicleId;
        if (!vehicleId) throw badRequest('vehicleId es obligatorio', { vehicleId: 'requerido' });
        await readableVehicle(store, ctx, vehicleId);

        const kind = text(body.kind, 'kind', 60);
        if (!kind) throw badRequest('kind es obligatorio', { kind: 'requerido' });
        if (!SEVERITIES.includes(body.severity)) {
            throw badRequest('severity debe ser info, warning o critical', { severity: SEVERITIES.join('|') });
        }
        const payload = body.payload ?? null;
        if (payload != null && typeof payload !== 'object') {
            throw badRequest('payload debe ser un objeto', { payload: 'objeto' });
        }
        const detectedAt = iso(body.detectedAt, 'detectedAt', { fallback: new Date().toISOString() });
        const bufferStartAt = iso(body.bufferStartAt, 'bufferStartAt');
        const bufferEndAt = iso(body.bufferEndAt, 'bufferEndAt');
        if (bufferStartAt && bufferEndAt && Date.parse(bufferStartAt) > Date.parse(bufferEndAt)) {
            throw badRequest('bufferStartAt no puede ser posterior a bufferEndAt', { buffer: 'rango' });
        }

        const anomaly = await transaction(db, async () => {
            const created = await store.createAnomaly({
                id: uuidv7(),
                orgId: ctx.orgId,
                vehicleId,
                detectedAt,
                kind,
                severity: body.severity,
                payload,
                bufferStartAt,
                bufferEndAt,
                createdBy: ctx.userId,
            });
            await audit(ctx, 'anomaly.create', 'anomaly', created.id, {
                after: { vehicleId, kind, severity: created.severity, detectedAt },
                changeLog: false,
            });
            return created;
        });
        return { anomaly };
    });

    router.add('PATCH', '/anomalies/:id', { scope: 'org', capability: 'dtc.write' }, async (ctx) => {
        const status = ctx.body?.status;
        if (!ANOMALY_STATUSES.includes(status)) {
            throw badRequest('status debe ser open, acknowledged o closed', { status: ANOMALY_STATUSES.join('|') });
        }
        return await transaction(db, async () => {
            const before = await store.getAnomaly(ctx.orgId, ctx.params.id);
            if (!before) throw notFound('Anomalía no encontrada');
            await readableVehicle(store, ctx, before.vehicleId);
            const updated = await store.updateAnomaly(ctx.orgId, before.id, {
                status,
                notifiedAt: status === 'open' ? before.notifiedAt : (before.notifiedAt ?? new Date().toISOString()),
            });
            await audit(ctx, 'anomaly.update', 'anomaly', before.id, {
                before: { status: before.status },
                after: { status: updated.status },
                changeLog: false,
            });
            return { anomaly: updated };
        });
    });

    // ------------------------------------------------------- grabaciones

    router.add('GET', '/recordings', { scope: 'any', capability: 'vehicle.read' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'recordings');
        await assertListVehicle(store, ctx);
        return { items: await store.listRecordings(ctx.orgId, await listFilters(store, ctx)) };
    });

    router.add('POST', '/recordings', { scope: 'any', capability: 'recording.write' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'recordings');
        assertLinkVehicleBody(ctx);
        const body = ctx.body ?? {};
        const vehicleId = isLink(ctx) ? ctx.vehicleId : body.vehicleId;
        if (!vehicleId) throw badRequest('vehicleId es obligatorio', { vehicleId: 'requerido' });
        await readableVehicle(store, ctx, vehicleId);

        const startedAt = iso(body.startedAt, 'startedAt', { fallback: new Date().toISOString() });
        const endedAt = iso(body.endedAt, 'endedAt');
        if (endedAt && Date.parse(endedAt) < Date.parse(startedAt)) {
            throw badRequest('endedAt no puede ser anterior a startedAt', { endedAt: 'rango' });
        }
        const source = isLink(ctx) ? 'personal' : 'shop';
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const id = typeof body.id === 'string' && uuidRe.test(body.id) ? body.id : uuidv7();
        const sampleRateMs = body.sampleRateMs == null ? null : Number(body.sampleRateMs);
        if (sampleRateMs != null && (!Number.isInteger(sampleRateMs) || sampleRateMs < 100 || sampleRateMs > 600000)) {
            throw badRequest('sampleRateMs debe estar entre 100 y 600000', { sampleRateMs: 'rango' });
        }

        const recording = await transaction(db, async () => {
            const created = await store.createRecording({
                id,
                orgId: ctx.orgId,
                vehicleId,
                startedAt,
                endedAt,
                source,
                sampleRateMs,
                retentionPolicy: text(body.retentionPolicy, 'retentionPolicy', 40),
                // Personal: 15 días prorrogables (docs §6.1); taller: sin caducidad.
                expiresAt: source === 'personal'
                    ? iso(body.expiresAt, 'expiresAt', { fallback: new Date(Date.now() + 15 * DAY_MS).toISOString() })
                    : null,
                createdBy: ctx.userId,
            });
            await audit(ctx, 'recording.create', 'recording', created.id, {
                after: { vehicleId, startedAt, source },
                changeLog: false,
            });
            return created;
        });
        return { recording };
    });

    router.add('POST', '/recordings/:id/chunks', { scope: 'any', capability: 'recording.write' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'recordings');
        const body = ctx.body ?? {};
        const seq = Number(body.seq);
        if (!Number.isInteger(seq) || seq < 0 || seq > 1_000_000) {
            throw badRequest('seq debe ser un entero ≥ 0', { seq: 'entero' });
        }
        if (typeof body.data !== 'string') {
            throw badRequest('data debe ser texto JSONL', { data: 'texto' });
        }
        const bytes = byteLength(body.data);
        if (bytes > MAX_CHUNK_BYTES) {
            throw badRequest(`El bloque supera ${MAX_CHUNK_BYTES} bytes`, { data: 'demasiado_grande' });
        }
        const encoding = body.encoding ?? 'jsonl';
        if (encoding !== 'jsonl') {
            throw badRequest('encoding soportado: jsonl', { encoding: 'jsonl' });
        }

        return await transaction(db, async () => {
            const recording = await store.getRecording(ctx.orgId, ctx.params.id);
            if (!recording) throw notFound('Grabación no encontrada');
            await readableVehicle(store, ctx, recording.vehicleId);
            if (recording.endedAt && !isLink(ctx)) {
                // El personal puede cerrar y subir un bloque final; el taller no
                // reabre grabaciones cerradas.
                throw conflict('La grabación ya está cerrada', { recording: 'cerrada' });
            }
            const result = await store.addRecordingChunk({
                id: uuidv7(),
                orgId: ctx.orgId,
                recordingId: recording.id,
                seq,
                startedAt: iso(body.startedAt, 'startedAt'),
                endedAt: iso(body.endedAt, 'endedAt'),
                sampleCount: Math.max(0, Math.floor(Number(body.sampleCount) || 0)),
                encoding,
                data: body.data,
            });
            if (!result) throw notFound('Grabación no encontrada');
            if (result.inserted) {
                await audit(ctx, 'recording.chunk', 'recording', recording.id, {
                    after: { seq, bytes, samples: Number(body.sampleCount) || 0 },
                    changeLog: false,
                });
            }
            return {
                chunk: {
                    seq: result.chunk.seq,
                    sizeBytes: result.chunk.sizeBytes,
                    sha256: result.chunk.sha256,
                    sampleCount: result.chunk.sampleCount,
                },
                inserted: result.inserted,
                chunkCount: (await store.getRecording(ctx.orgId, recording.id)).chunkCount,
            };
        });
    });

    router.add('GET', '/recordings/:id/chunks/:seq', { scope: 'any', capability: 'vehicle.read' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'recordings');
        const recording = await store.getRecording(ctx.orgId, ctx.params.id);
        if (!recording) throw notFound('Grabación no encontrada');
        await readableVehicle(store, ctx, recording.vehicleId);
        const chunk = await store.getRecordingChunk(ctx.orgId, recording.id, Number(ctx.params.seq));
        if (!chunk) throw notFound('Bloque no encontrado');
        return { chunk };
    });

    router.add('DELETE', '/recordings/:id', { scope: 'org', capability: 'purge' }, async (ctx) => (
        await transaction(db, async () => {
            const recording = await store.getRecording(ctx.orgId, ctx.params.id);
            if (!recording) throw notFound('Grabación no encontrada');
            await store.deleteRecording(ctx.orgId, recording.id);
            await audit(ctx, 'recording.delete', 'recording', recording.id, {
                before: { vehicleId: recording.vehicleId, startedAt: recording.startedAt },
                changeLog: false,
            });
            return { deleted: true, id: recording.id };
        })
    ));
}

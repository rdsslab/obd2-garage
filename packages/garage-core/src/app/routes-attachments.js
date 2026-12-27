/**
 * Adjuntos (docs §8.7): fotos de factura y documentos.
 *
 * Se suben como base64 (el cuerpo HTTP ya es JSON) y se descargan como binario
 * con el `mime` correcto. El servidor calcula tamaño y SHA-256. El vínculo de
 * la PWA personal solo puede subir adjuntos de SU vehículo y con el permiso
 * granular `attachments`; la descarga también queda acotada al vehículo.
 */
import crypto from 'node:crypto';
import { fromBase64 } from '../bytes.js';
import { uuidv7, MANAGEMENT_ROLES } from '@obd2/shop-core';
import { forbidden, notFound, badRequest } from '../errors.js';
import { transaction } from './db.js';
import {
    isLink, readableVehicle, assertLinkVehicleBody, assertLinkPermission, vehicleListFilters,
} from '../access.js';

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 16;

/** MIME permitidos y extensión para el nombre de descarga. */
const MIME_EXT = Object.freeze({
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'application/pdf': 'pdf',
});

const KINDS = new Set(['photo', 'invoice', 'document', 'other']);

const pageParams = (query) => ({
    limit: Math.min(Math.max(1, Number(query.get('limit')) || 50), 200),
    offset: Math.max(0, Number(query.get('offset')) || 0),
});

/** Entidad del taller → método del store que sabe a qué vehículo pertenece. */
const ENTITY_LOADERS = Object.freeze({
    vehicle: null, // el propio vehículo
    fuel_entry: async (store, orgId, id) => await store.getFuelEntry(orgId, id),
    expense: async (store, orgId, id) => await store.getExpense(orgId, id),
    maintenance_plan: async (store, orgId, id) => await store.getMaintenancePlan(orgId, id),
    maintenance_record: async (store, orgId, id) => await store.getMaintenanceRecord(orgId, id),
    dtc_event: async (store, orgId, id) => await store.getDtcEvent(orgId, id),
    anomaly: async (store, orgId, id) => await store.getAnomaly(orgId, id),
    recording: async (store, orgId, id) => await store.getRecording(orgId, id),
});

/** Normaliza y valida el tipo de adjunto. */
const normalizeKind = (value) => {
    if (value == null || value === '') return 'photo';
    if (typeof value !== 'string' || !KINDS.has(value.trim().toLowerCase())) {
        throw badRequest('kind debe ser photo, invoice, document u other', { kind: [...KINDS].join('|') });
    }
    return value.trim().toLowerCase();
};

const normalizeEntity = (value) => {
    const entity = String(value ?? 'vehicle').trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(ENTITY_LOADERS, entity)) {
        throw badRequest('entity no soportada para adjuntos', { entity: Object.keys(ENTITY_LOADERS).join('|') });
    }
    return entity;
};

const normalizeMime = (value) => {
    const mime = String(value ?? '').trim().toLowerCase();
    if (!MIME_EXT[mime]) {
        throw badRequest('Formato de adjunto no permitido', { mime: Object.keys(MIME_EXT).join('|') });
    }
    return mime;
};

/** Acepta base64 puro o data URL y devuelve bytes. */
const decodeBase64 = (value) => {
    if (typeof value !== 'string' || !value.trim()) {
        throw badRequest('data es obligatorio (base64)', { data: 'requerido' });
    }
    const clean = value.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    if (clean.length > MAX_BASE64_CHARS) {
        throw badRequest(`El adjunto supera ${MAX_ATTACHMENT_BYTES} bytes`, { data: 'demasiado_grande' });
    }
    if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
        throw badRequest('data no es base64 válido', { data: 'base64' });
    }
    const bytes = fromBase64(clean);
    if (!bytes.length) throw badRequest('El adjunto está vacío', { data: 'vacío' });
    if (bytes.length > MAX_ATTACHMENT_BYTES) {
        throw badRequest(`El adjunto supera ${MAX_ATTACHMENT_BYTES} bytes`, { data: 'demasiado_grande' });
    }
    return bytes;
};

/**
 * Impide adjuntar a una entidad de otro vehículo (o de otra organización).
 * Devuelve el `entityId` normalizado.
 */
async function assertEntityVehicle(store, ctx, { entity, entityId, vehicleId }) {
    if (entity === 'vehicle') {
        if (entityId != null && String(entityId) !== String(vehicleId)) {
            throw badRequest('entityId no coincide con el vehículo', { entityId: 'vehículo-distinto' });
        }
        return vehicleId;
    }
    if (entityId == null || entityId === '') {
        throw badRequest('entityId es obligatorio para esta entidad', { entityId: 'requerido' });
    }
    const record = await ENTITY_LOADERS[entity](store, ctx.orgId, entityId);
    if (!record || String(record.vehicleId) !== String(vehicleId)) {
        throw badRequest('La entidad no existe en este vehículo', { entityId: 'desconocido' });
    }
    return String(entityId);
}

const readableAttachment = async (store, ctx, id) => {
    const attachment = await store.getAttachment(ctx.orgId, id);
    if (!attachment) throw notFound('Adjunto no encontrado');
    await readableVehicle(store, ctx, attachment.vehicleId);
    return attachment;
};

const filenameFor = (attachment) => {
    const ext = MIME_EXT[attachment.mime] ?? 'bin';
    return `${attachment.entity}-${attachment.id}.${ext}`;
};

export function registerAttachmentRoutes(router, { store, db, audit }) {
    router.add('GET', '/attachments', { scope: 'any', capability: 'vehicle.read' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'attachments');
        if (ctx.query.get('vehicle')) await readableVehicle(store, ctx, ctx.query.get('vehicle'));
        const filters = await vehicleListFilters(store, ctx, pageParams(ctx.query));
        if (ctx.query.get('entity')) filters.entity = ctx.query.get('entity').trim().toLowerCase();
        if (ctx.query.get('entityId')) filters.entityId = ctx.query.get('entityId');
        if (ctx.query.get('kind')) filters.kind = ctx.query.get('kind').trim().toLowerCase();
        return { items: await store.listAttachments(ctx.orgId, filters) };
    });

    router.add('GET', '/attachments/:id', { scope: 'any', capability: 'vehicle.read' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'attachments');
        const attachment = await readableAttachment(store, ctx, ctx.params.id);
        const found = await store.getAttachmentData(ctx.orgId, attachment.id);
        if (!found) throw notFound('Adjunto no encontrado');
        return {
            binary: {
                status: 200,
                mime: found.mime,
                body: found.data,
                filename: filenameFor(found),
            },
        };
    });

    router.add('POST', '/attachments', { scope: 'any', capability: 'attachment.write' }, async (ctx) => {
        await assertLinkPermission(store, ctx, 'attachments');
        assertLinkVehicleBody(ctx);
        const body = ctx.body ?? {};
        const vehicleId = isLink(ctx) ? ctx.vehicleId : body.vehicleId;
        if (!vehicleId) throw badRequest('vehicleId es obligatorio', { vehicleId: 'requerido' });
        await readableVehicle(store, ctx, vehicleId);

        const entity = normalizeEntity(body.entity);
        const entityId = await assertEntityVehicle(store, ctx, {
            entity, entityId: body.entityId ?? null, vehicleId,
        });
        const kind = normalizeKind(body.kind);
        const mime = normalizeMime(body.mime);
        const bytes = decodeBase64(body.data);
        const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        if (body.sha256 != null && String(body.sha256).toLowerCase() !== sha256) {
            throw badRequest('sha256 no coincide con el contenido', { sha256: 'no-coincide' });
        }

        const attachment = await transaction(db, async () => {
            const created = await store.createAttachment({
                id: uuidv7(),
                orgId: ctx.orgId,
                vehicleId,
                entity,
                entityId,
                kind,
                mime,
                sizeBytes: bytes.length,
                sha256,
                data: bytes,
                createdBy: ctx.userId,
            });
            await audit(ctx, 'attachment.create', 'attachment', created.id, {
                after: { vehicleId, entity, entityId, kind, mime, sizeBytes: created.sizeBytes, sha256 },
                changeLog: false,
            });
            return created;
        });
        return { attachment };
    });

    router.add('DELETE', '/attachments/:id', { scope: 'org', capability: 'attachment.write' }, async (ctx) => (
        await transaction(db, async () => {
            const attachment = await readableAttachment(store, ctx, ctx.params.id);
            // Autor o administración (docs §8.7); el coste de borrar es alto.
            if (!MANAGEMENT_ROLES.includes(ctx.role)
                && String(attachment.createdBy ?? '') !== String(ctx.userId)) {
                throw forbidden('Solo el autor o un administrador puede borrar el adjunto');
            }
            await store.deleteAttachment(ctx.orgId, attachment.id);
            await audit(ctx, 'attachment.delete', 'attachment', attachment.id, {
                before: {
                    vehicleId: attachment.vehicleId, entity: attachment.entity,
                    entityId: attachment.entityId, sizeBytes: attachment.sizeBytes,
                },
                changeLog: false,
            });
            return { deleted: true, id: attachment.id };
        })
    ));
}

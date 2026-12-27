/**
 * Pruebas de adjuntos (docs §4.7 y §8.7): subida en base64, metadatos sin
 * BLOB, descarga binaria con su mime, permiso granular del vínculo, borrado
 * del autor/admin, validación y aislamiento entre organizaciones.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, createShop, addMember, addCustomerUser, BASE } from './helpers.js';

const PNG_BYTES = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/l6hR0QAAAABJRU5ErkJggg==',
    'base64',
);
const PNG_BASE64 = PNG_BYTES.toString('base64');
const PNG_SHA = crypto.createHash('sha256').update(PNG_BYTES).digest('hex');

const vehicleBody = (extra = {}) => ({
    plate: `ATT-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Toyota', model: 'Corolla', year: 2019, currency: 'USD', ...extra,
});

const uploadBody = (vehicleId, extra = {}) => ({
    vehicleId,
    entity: 'vehicle',
    kind: 'invoice',
    mime: 'image/png',
    data: PNG_BASE64,
    sha256: PNG_SHA,
    ...extra,
});

async function createVehicle(t, shop) {
    const res = await t.call('POST', '/vehicles', {
        token: shop.token, org: shop.orgId, body: vehicleBody(),
    });
    return res.body.vehicle.id;
}

async function pair(t, shop, vehicleId, permissions) {
    const code = await t.call('POST', `/vehicles/${vehicleId}/pairing-code`, {
        token: shop.token, org: shop.orgId,
    });
    const accepted = await t.call('POST', '/vehicle-links/accept', {
        body: { code: code.body.code, permissions },
    });
    return accepted.body.token;
}

/** Descarga binaria real: `call` siempre intenta leer JSON. */
async function download(t, path, { token = null, org = null } = {}) {
    const res = await fetch(`${t.base}${BASE}${path}`, {
        headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(org ? { 'x-org-id': org } : {}),
        },
    });
    return {
        status: res.status,
        headers: res.headers,
        body: Buffer.from(await res.arrayBuffer()),
    };
}

test('adjunto: subir, listar sin BLOB, descargar binario y borrar con auditoría', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Adjuntos');
        const vehicleId = await createVehicle(t, shop);
        const tech = await addMember(t.call, shop, 'technician');
        const otherTech = await addMember(t.call, shop, 'technician');

        const created = await t.call('POST', '/attachments', {
            token: tech.token, org: shop.orgId, body: uploadBody(vehicleId),
        });
        assert.equal(created.status, 200);
        const attachment = created.body.attachment;
        assert.equal(attachment.vehicleId, vehicleId);
        assert.equal(attachment.entity, 'vehicle');
        assert.equal(attachment.entityId, vehicleId);
        assert.equal(attachment.kind, 'invoice');
        assert.equal(attachment.mime, 'image/png');
        assert.equal(attachment.sizeBytes, PNG_BYTES.length);
        assert.equal(attachment.sha256, PNG_SHA);
        assert.equal(attachment.createdBy, tech.userId);
        assert.equal(attachment.data, undefined); // el BLOB no viaja en el JSON

        const list = await t.call('GET', `/attachments?vehicle=${vehicleId}`, {
            token: otherTech.token, org: shop.orgId,
        });
        assert.equal(list.status, 200);
        assert.equal(list.body.items.length, 1);
        assert.equal(list.body.items[0].id, attachment.id);
        assert.equal(list.body.items[0].data, undefined);

        const file = await download(t, `/attachments/${attachment.id}`, {
            token: otherTech.token, org: shop.orgId,
        });
        assert.equal(file.status, 200);
        assert.equal(file.headers.get('content-type'), 'image/png');
        assert.match(file.headers.get('content-disposition'), /inline; filename="vehicle-.*\.png"/);
        assert.deepEqual(file.body, PNG_BYTES);

        // Solo el autor o un admin borra; otro técnico recibe 403.
        const denied = await t.call('DELETE', `/attachments/${attachment.id}`, {
            token: otherTech.token, org: shop.orgId,
        });
        assert.equal(denied.status, 403);

        const removed = await t.call('DELETE', `/attachments/${attachment.id}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(removed.status, 200);
        assert.equal(removed.body.deleted, true);
        assert.equal((await t.call('GET', `/attachments?vehicle=${vehicleId}`, {
            token: shop.token, org: shop.orgId,
        })).body.items.length, 0);
        assert.equal((await download(t, `/attachments/${attachment.id}`, {
            token: shop.token, org: shop.orgId,
        })).status, 404);

        // La subida y el borrado quedan auditados (sin volcar el contenido).
        const audit = await t.db.prepare(
            `SELECT action FROM audit_event WHERE org_id = ? AND action LIKE 'attachment.%' ORDER BY created_at`,
        ).all(shop.orgId).map(r => r.action);
        assert.deepEqual(audit, ['attachment.create', 'attachment.delete']);
    } finally { await t.close(); }
});

test('adjunto de vínculo: solo su vehículo y solo con permiso attachments', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Vínculo');
        const vehicleId = await createVehicle(t, shop);
        const otherVehicleId = await createVehicle(t, shop);

        const noPerm = await pair(t, shop, vehicleId, { dtc: true, attachments: false });
        const denied = await t.call('POST', '/attachments', {
            token: noPerm, body: uploadBody(vehicleId),
        });
        assert.equal(denied.status, 403);

        const token = await pair(t, shop, vehicleId, { attachments: true });
        // El vínculo no puede elegir otro vehículo ni intentarlo.
        const spoof = await t.call('POST', '/attachments', {
            token, body: uploadBody(otherVehicleId),
        });
        assert.equal(spoof.status, 404);

        const created = await t.call('POST', '/attachments', {
            token, body: uploadBody(vehicleId),
        });
        assert.equal(created.status, 200);
        assert.equal(created.body.attachment.vehicleId, vehicleId);

        // Se ignora un vehicleId ausente: el servidor lo toma del token.
        const implicit = await t.call('POST', '/attachments', {
            token, body: { ...uploadBody(vehicleId), vehicleId: undefined },
        });
        assert.equal(implicit.status, 200);
        assert.equal(implicit.body.attachment.vehicleId, vehicleId);

        const list = await t.call('GET', '/attachments', { token });
        assert.equal(list.status, 200);
        assert.equal(list.body.items.length, 2);
        assert.ok(list.body.items.every(a => a.vehicleId === vehicleId));

        const file = await download(t, `/attachments/${created.body.attachment.id}`, { token });
        assert.equal(file.status, 200);
        assert.deepEqual(file.body, PNG_BYTES);

        // El token de vínculo no borra (ruta de organización).
        const del = await t.call('DELETE', `/attachments/${created.body.attachment.id}`, { token });
        assert.notEqual(del.status, 200);
    } finally { await t.close(); }
});

test('adjunto: aislamiento entre talleres, solo su vehículo y borrado de entidad de otro vehículo', async () => {
    const t = await startApp();
    try {
        const shopA = await createShop(t.call, 'Taller A');
        const shopB = await createShop(t.call, 'Taller B');
        const vehicleId = await createVehicle(t, shopA);
        const otherId = await createVehicle(t, shopA);

        const created = await t.call('POST', '/attachments', {
            token: shopA.token, org: shopA.orgId, body: uploadBody(vehicleId),
        });
        const attachmentId = created.body.attachment.id;

        // Otro taller no lo ve, no lo descarga y no lo lista.
        const listB = await t.call('GET', '/attachments', { token: shopB.token, org: shopB.orgId });
        assert.equal(listB.body.items.length, 0);
        assert.equal((await download(t, `/attachments/${attachmentId}`, {
            token: shopB.token, org: shopB.orgId,
        })).status, 404);

        // Adjuntar a un llenado de otro vehículo se rechaza.
        const fuel = await t.call('POST', '/fuel-entries', {
            token: shopA.token, org: shopA.orgId,
            body: {
                vehicleId: otherId, filledAt: '2026-03-01T10:00:00Z', odometerM: 1000,
                volumeMl: 30000, totalCents: 4500,
            },
        });
        assert.equal(fuel.status, 200);
        const wrongEntity = await t.call('POST', '/attachments', {
            token: shopA.token, org: shopA.orgId,
            body: uploadBody(vehicleId, { entity: 'fuel_entry', entityId: fuel.body.entry.id }),
        });
        assert.equal(wrongEntity.status, 400);

        // Con la entidad correcta sí se acepta.
        const rightEntity = await t.call('POST', '/attachments', {
            token: shopA.token, org: shopA.orgId,
            body: uploadBody(otherId, { entity: 'fuel_entry', entityId: fuel.body.entry.id }),
        });
        assert.equal(rightEntity.status, 200);
        assert.equal(rightEntity.body.attachment.entity, 'fuel_entry');
        assert.equal(rightEntity.body.attachment.entityId, fuel.body.entry.id);

        // El customer solo ve los adjuntos de SU vehículo.
        const customer = await addCustomerUser(t.store, shopA.orgId, { email: 'att-c@correo.test' });
        await t.call('PATCH', `/vehicles/${vehicleId}`, {
            token: shopA.token, org: shopA.orgId, body: { customerId: customer.customerId },
        });
        const login = await t.call('POST', '/auth/login', {
            body: { email: 'att-c@correo.test', password: 'clave-cliente-1' },
        });
        const customerList = await t.call('GET', '/attachments', {
            token: login.body.token, org: shopA.orgId,
        });
        assert.equal(customerList.status, 200);
        assert.equal(customerList.body.items.length, 1);
        assert.equal(customerList.body.items[0].vehicleId, vehicleId);
        assert.equal((await download(t, `/attachments/${attachmentId}`, {
            token: login.body.token, org: shopA.orgId,
        })).status, 200);
    } finally { await t.close(); }
});

test('adjunto: validación de mime, base64, sha256, kind, entity y tamaño', async () => {
    const t = await startApp({ config: { maxBodyBytes: 9 * 1024 * 1024 } });
    try {
        const shop = await createShop(t.call, 'Taller Validación');
        const vehicleId = await createVehicle(t, shop);
        const call = (body) => t.call('POST', '/attachments', {
            token: shop.token, org: shop.orgId, body: { vehicleId, ...body },
        });

        assert.equal((await call({ mime: 'text/html', data: PNG_BASE64 })).status, 400);
        assert.equal((await call({ mime: 'image/png', data: 'no-es-base64!' })).status, 400);
        assert.equal((await call({ mime: 'image/png', data: PNG_BASE64, sha256: '0'.repeat(64) })).status, 400);
        assert.equal((await call({ mime: 'image/png', data: PNG_BASE64, kind: 'otro' })).status, 400);
        assert.equal((await call({ mime: 'image/png', data: PNG_BASE64, entity: 'desconocida' })).status, 400);
        assert.equal((await call({ mime: 'image/png', data: PNG_BASE64, entity: 'fuel_entry' })).status, 400);

        const huge = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
        const tooBig = await call({ mime: 'application/pdf', data: huge.toString('base64') });
        assert.equal(tooBig.status, 400);
        assert.match(tooBig.body.error, /supera/);

        const ok = await call({ mime: 'application/pdf', data: PNG_BASE64, kind: 'document' });
        assert.equal(ok.status, 200);
        assert.equal(ok.body.attachment.kind, 'document');
    } finally { await t.close(); }
});

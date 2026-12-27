/**
 * Pruebas de diagnóstico, anomalías y grabaciones (docs §8.6):
 * historial de DTC, consentimiento granular del vínculo, bloques idempotentes
 * con hash del servidor, purga explícita y aislamiento por organización.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, createShop, addMember, addCustomerUser } from './helpers.js';

const vehicleBody = (extra = {}) => ({
    plate: `DIA-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Seat', model: 'Ibiza', year: 2012, currency: 'USD', ...extra,
});

async function setupVehicle(t, shop) {
    const vehicle = await t.call('POST', '/vehicles', {
        token: shop.token, org: shop.orgId, body: vehicleBody(),
    });
    return vehicle.body.vehicle.id;
}

async function pair(t, shop, permissions) {
    const vehicleId = await setupVehicle(t, shop);
    const code = await t.call('POST', `/vehicles/${vehicleId}/pairing-code`, {
        token: shop.token, org: shop.orgId,
    });
    const accepted = await t.call('POST', '/vehicle-links/accept', {
        body: { code: code.body.code, permissions },
    });
    return { vehicleId, token: accepted.body.token, linkId: accepted.body.link.id };
}

test('dtc: historial completo — cada lectura es un evento, ordenado por fecha', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller DTC');
        const vehicleId = await setupVehicle(t, shop);
        const tech = await addMember(t.call, shop, 'technician');
        const reception = await addMember(t.call, shop, 'reception');

        // Recepción puede leer pero no registrar (docs §8.6).
        const no = await t.call('POST', '/dtc-events', {
            token: reception.token, org: shop.orgId,
            body: { vehicleId, codes: ['P0300'] },
        });
        assert.equal(no.status, 403);

        const first = await t.call('POST', '/dtc-events', {
            token: tech.token, org: shop.orgId,
            body: {
                vehicleId, readAt: '2026-01-10T09:00:00Z', codes: ['P0171', 'P0300'],
                milStatus: 'on', freezeFrame: { rpm: 820 },
            },
        });
        assert.equal(first.status, 200);
        assert.equal(first.body.event.source, 'shop');
        assert.equal(first.body.event.codes.length, 2);
        assert.equal(first.body.event.milStatus, 'on');

        // Segunda lectura: el código se borró.
        const second = await t.call('POST', '/dtc-events', {
            token: tech.token, org: shop.orgId,
            body: { vehicleId, readAt: '2026-02-01T10:00:00Z', codes: [], cleared: true },
        });
        assert.equal(second.body.event.cleared, true);

        const list = await t.call('GET', `/dtc-events?vehicle=${vehicleId}`, {
            token: reception.token, org: shop.orgId,
        });
        assert.equal(list.status, 200);
        assert.equal(list.body.items.length, 2); // historial, no solo la última
        assert.equal(list.body.items[0].readAt, '2026-02-01T10:00:00.000Z');
        assert.equal(list.body.items[1].readAt, '2026-01-10T09:00:00.000Z');
        assert.deepEqual(list.body.items[1].freezeFrame, { rpm: 820 });

        // Un customer solo ve lecturas de SUS vehículos.
        const customer = await addCustomerUser(t.store, shop.orgId, { email: 'dtc-c@correo.test' });
        await t.call('PATCH', `/vehicles/${vehicleId}`, {
            token: shop.token, org: shop.orgId, body: { customerId: customer.customerId },
        });
        const login = await t.call('POST', '/auth/login', {
            body: { email: 'dtc-c@correo.test', password: 'clave-cliente-1' },
        });
        const own = await t.call('GET', '/dtc-events', { token: login.body.token, org: shop.orgId });
        assert.equal(own.body.items.length, 2);
        const otherVehicle = await setupVehicle(t, shop);
        const other = await t.call('GET', `/dtc-events?vehicle=${otherVehicle}`, {
            token: login.body.token, org: shop.orgId,
        });
        assert.equal(other.status, 404);
    } finally {
        await t.close();
    }
});

test('dtc: validaciones de forma y aislamiento por organización', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller A DTC');
        const b = await createShop(t.call, 'Taller B DTC');
        const vehicleA = await setupVehicle(t, a);

        const badVehicle = await t.call('POST', '/dtc-events', {
            token: a.token, org: a.orgId, body: { codes: ['P0300'] },
        });
        assert.equal(badVehicle.status, 400);
        const badDate = await t.call('POST', '/dtc-events', {
            token: a.token, org: a.orgId, body: { vehicleId: vehicleA, readAt: 'ayer' },
        });
        assert.equal(badDate.status, 400);
        const badCodes = await t.call('POST', '/dtc-events', {
            token: a.token, org: a.orgId, body: { vehicleId: vehicleA, codes: [42] },
        });
        assert.equal(badCodes.status, 400);

        // B no puede registrar sobre el vehículo de A.
        const cross = await t.call('POST', '/dtc-events', {
            token: b.token, org: b.orgId, body: { vehicleId: vehicleA, codes: ['P0300'] },
        });
        assert.equal(cross.status, 404);

        await t.call('POST', '/dtc-events', {
            token: a.token, org: a.orgId, body: { vehicleId: vehicleA, codes: ['P0300'] },
        });
        const listB = await t.call('GET', '/dtc-events', { token: b.token, org: b.orgId });
        assert.equal(listB.body.items.length, 0);
        const listA = await t.call('GET', '/dtc-events', { token: a.token, org: a.orgId });
        assert.equal(listA.body.items.length, 1);
    } finally {
        await t.close();
    }
});

test('vínculo: sube DTC y anomalías solo con permiso y solo de su vehículo', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Vinculo DTC');
        const { vehicleId, token: linkToken } = await pair(t, shop, { dtc: true, recordings: false });

        const upload = await t.call('POST', '/dtc-events', {
            token: linkToken,
            body: { vehicleId, codes: ['P0420'], milStatus: 'on' },
        });
        assert.equal(upload.status, 200);
        assert.equal(upload.body.event.source, 'personal');
        assert.equal(upload.body.event.vehicleId, vehicleId);

        // La lectura viaja al taller.
        const list = await t.call('GET', '/dtc-events', { token: shop.token, org: shop.orgId });
        assert.equal(list.body.items.length, 1);
        assert.equal(list.body.items[0].source, 'personal');

        // Su propio historial, sin X-Org-Id (lo pone el token).
        const own = await t.call('GET', '/dtc-events', { token: linkToken });
        assert.equal(own.status, 200);
        assert.equal(own.body.items.length, 1);

        // Anomalía permitida por dtc.
        const anomaly = await t.call('POST', '/anomalies', {
            token: linkToken,
            body: {
                vehicleId, kind: 'coolant_temp_high', severity: 'critical',
                payload: { celsius: 108 }, bufferStartAt: '2026-03-01T10:00:00Z',
                bufferEndAt: '2026-03-01T10:05:00Z',
            },
        });
        assert.equal(anomaly.status, 200);
        assert.equal(anomaly.body.anomaly.status, 'open');

        // Grabaciones NO autorizadas por este vínculo.
        const rec = await t.call('POST', '/recordings', {
            token: linkToken, body: { vehicleId, sampleRateMs: 1000 },
        });
        assert.equal(rec.status, 403);
        const recList = await t.call('GET', '/recordings', { token: linkToken });
        assert.equal(recList.status, 403);

        // No puede apuntar a otro vehículo.
        const other = await setupVehicle(t, shop);
        const cross = await t.call('POST', '/dtc-events', {
            token: linkToken, body: { vehicleId: other, codes: ['P0300'] },
        });
        assert.equal(cross.status, 404);
    } finally {
        await t.close();
    }
});

test('grabaciones: bloques idempotentes por seq, hash del servidor y caducidad personal', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Grabaciones');
        const { vehicleId, token: linkToken } = await pair(t, shop, { recordings: true, dtc: false });

        const created = await t.call('POST', '/recordings', {
            token: linkToken,
            body: { vehicleId, startedAt: '2026-03-02T08:00:00Z', sampleRateMs: 1000 },
        });
        assert.equal(created.status, 200);
        assert.equal(created.body.recording.source, 'personal');
        assert.ok(created.body.recording.expiresAt, 'grabación personal con caducidad');
        const recordingId = created.body.recording.id;

        const lines = `${JSON.stringify({ t: '2026-03-02T08:00:00Z', rpm: 800 })}\n`
            + `${JSON.stringify({ t: '2026-03-02T08:00:01Z', rpm: 820 })}`;
        const chunk = await t.call('POST', `/recordings/${recordingId}/chunks`, {
            token: linkToken,
            body: { seq: 0, data: lines, sampleCount: 2, startedAt: '2026-03-02T08:00:00Z' },
        });
        assert.equal(chunk.status, 200);
        assert.equal(chunk.body.inserted, true);
        assert.equal(chunk.body.chunk.sizeBytes, Buffer.byteLength(lines));
        assert.equal(chunk.body.chunk.sha256, crypto.createHash('sha256').update(lines).digest('hex'));
        assert.equal(chunk.body.chunkCount, 1);

        // Reintento del mismo seq: idempotente, no duplica ni reescribe.
        const replay = await t.call('POST', `/recordings/${recordingId}/chunks`, {
            token: linkToken, body: { seq: 0, data: 'distinto', sampleCount: 9 },
        });
        assert.equal(replay.status, 200);
        assert.equal(replay.body.inserted, false);
        assert.equal(replay.body.chunk.sha256, chunk.body.chunk.sha256);
        assert.equal(replay.body.chunkCount, 1);

        const second = await t.call('POST', `/recordings/${recordingId}/chunks`, {
            token: linkToken, body: { seq: 1, data: '{"rpm":900}', sampleCount: 1 },
        });
        assert.equal(second.body.chunkCount, 2);

        const list = await t.call('GET', `/recordings?vehicle=${vehicleId}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(list.body.items[0].chunkCount, 2);
        assert.equal(list.body.items[0].totalSamples, 3);

        const download = await t.call('GET', `/recordings/${recordingId}/chunks/0`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(download.body.chunk.data, lines);

        // Un técnico NO purga grabaciones (capability purge).
        const tech = await addMember(t.call, shop, 'technician');
        const denied = await t.call('DELETE', `/recordings/${recordingId}`, {
            token: tech.token, org: shop.orgId,
        });
        assert.equal(denied.status, 403);
        const purge = await t.call('DELETE', `/recordings/${recordingId}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(purge.status, 200);
        const empty = await t.call('GET', `/recordings/${recordingId}/chunks/0`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(empty.status, 404);
    } finally {
        await t.close();
    }
});

test('grabaciones del taller: sin caducidad y con cierre; anomalías se reconocen y cierran', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Cierre');
        const vehicleId = await setupVehicle(t, shop);

        const rec = await t.call('POST', '/recordings', {
            token: shop.token, org: shop.orgId,
            body: { vehicleId, startedAt: '2026-03-03T08:00:00Z', endedAt: '2026-03-03T08:05:00Z' },
        });
        assert.equal(rec.status, 200);
        assert.equal(rec.body.recording.source, 'shop');
        assert.equal(rec.body.recording.expiresAt, null);

        // Cerrada: el taller no acepta más bloques.
        const late = await t.call('POST', `/recordings/${rec.body.recording.id}/chunks`, {
            token: shop.token, org: shop.orgId, body: { seq: 0, data: '{}' },
        });
        assert.equal(late.status, 409);

        const anomaly = await t.call('POST', '/anomalies', {
            token: shop.token, org: shop.orgId,
            body: { vehicleId, kind: 'mil_on', severity: 'warning' },
        });
        const id = anomaly.body.anomaly.id;
        const ack = await t.call('PATCH', `/anomalies/${id}`, {
            token: shop.token, org: shop.orgId, body: { status: 'acknowledged' },
        });
        assert.equal(ack.status, 200);
        assert.equal(ack.body.anomaly.status, 'acknowledged');
        assert.ok(ack.body.anomaly.notifiedAt);
        const close = await t.call('PATCH', `/anomalies/${id}`, {
            token: shop.token, org: shop.orgId, body: { status: 'closed' },
        });
        assert.equal(close.body.anomaly.status, 'closed');
        const invalid = await t.call('PATCH', `/anomalies/${id}`, {
            token: shop.token, org: shop.orgId, body: { status: 'resuelta' },
        });
        assert.equal(invalid.status, 400);

        const open = await t.call('GET', '/anomalies?status=open', {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(open.body.items.length, 0);
        const closed = await t.call('GET', '/anomalies?status=closed', {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(closed.body.items.length, 1);
        assert.deepEqual(closed.body.items[0].payload, null);

        // Auditoría del ciclo completo.
        const audit = await t.call('GET', '/admin/audit?entity=anomaly', {
            token: shop.token, org: shop.orgId,
        });
        const actions = audit.body.items.map(i => i.action);
        assert.ok(actions.includes('anomaly.create'));
        assert.ok(actions.includes('anomaly.update'));
    } finally {
        await t.close();
    }
});

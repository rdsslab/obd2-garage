/**
 * Pruebas del emparejamiento PWA personal ↔ taller (docs §7.6 y §8.3):
 * código con TTL y un solo uso, token de vínculo acotado a un vehículo,
 * consentimiento granular, revocación y límites de intentos.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, createShop, addMember, addCustomerUser } from './helpers.js';

const vehicleBody = (extra = {}) => ({
    plate: `LNK-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Mazda',
    model: '3',
    year: 2016,
    currency: 'USD',
    ...extra,
});

/** Alta de vehículo + generación de código (retorna el code en claro). */
const setupVehicle = async (t, shop) => {
    const vehicle = await t.call('POST', '/vehicles', {
        token: shop.token, org: shop.orgId, body: vehicleBody(),
    });
    const code = await t.call('POST', `/vehicles/${vehicle.body.vehicle.id}/pairing-code`, {
        token: shop.token, org: shop.orgId,
    });
    return { vehicleId: vehicle.body.vehicle.id, code: code.body.code, linkId: code.body.link.id };
};

test('pairing: técnico genera código, la PWA personal lo acepta sin cuenta', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Enlace');
        const tech = await addMember(t.call, shop, 'technician');
        const { vehicleId, code } = await setupVehicle(t, { ...shop, token: tech.token });

        assert.match(code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);

        // El hash del código nunca viaja: la respuesta no lo contiene.
        const links = await t.call('GET', '/vehicle-links', { token: shop.token, org: shop.orgId });
        assert.equal(links.body.items[0].status, 'pending');
        assert.ok(!JSON.stringify(links.body).includes(code.toLowerCase()));

        const accepted = await t.call('POST', '/vehicle-links/accept', {
            body: { code, permissions: { fuel: true, dtc: true, recordings: false } },
        });
        assert.equal(accepted.status, 200);
        assert.ok(accepted.body.token);
        assert.equal(accepted.body.link.status, 'active');
        assert.equal(accepted.body.vehicle.id, vehicleId);
        assert.equal(accepted.body.org.name, 'Taller Enlace');
        assert.equal(accepted.body.link.permissions.fuel, true);
        assert.equal(accepted.body.link.permissions.recordings, false);
        // Las claves no pedidas toman el valor por defecto del taller.
        assert.equal(accepted.body.link.permissions.expenses, false);

        // El token de vínculo consulta su estado.
        const me = await t.call('GET', '/link/me', { token: accepted.body.token });
        assert.equal(me.status, 200);
        assert.equal(me.body.link.id, accepted.body.link.id);
        assert.equal(me.body.vehicle.plate, accepted.body.vehicle.plate);
    } finally {
        await t.close();
    }
});

test('pairing: el código caduca y es de un solo uso; el nuevo invalida al anterior', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Un Uso');
        const { code } = await setupVehicle(t, shop);

        const first = await t.call('POST', '/vehicle-links/accept', { body: { code } });
        assert.equal(first.status, 200);

        // Reutilizar el mismo código: ya no está pendiente.
        const replay = await t.call('POST', '/vehicle-links/accept', { body: { code } });
        assert.equal(replay.status, 401);

        // Un código nuevo del mismo vehículo revoca al pendiente anterior.
        const v2 = await t.call('POST', '/vehicles', { token: shop.token, org: shop.orgId, body: vehicleBody() });
        const c1 = await t.call('POST', `/vehicles/${v2.body.vehicle.id}/pairing-code`, { token: shop.token, org: shop.orgId });
        const c2 = await t.call('POST', `/vehicles/${v2.body.vehicle.id}/pairing-code`, { token: shop.token, org: shop.orgId });
        assert.notEqual(c1.body.code, c2.body.code);
        const rejected = await t.call('POST', '/vehicle-links/accept', { body: { code: c1.body.code } });
        assert.equal(rejected.status, 401);
        const ok = await t.call('POST', '/vehicle-links/accept', { body: { code: c2.body.code } });
        assert.equal(ok.status, 200);
    } finally {
        await t.close();
    }
});

test('pairing: formato inválido, código desconocido y límite de intentos por IP', async () => {
    const t = await startApp({ config: { pairingAttemptsPerMinute: 3 } });
    try {
        const bad = await t.call('POST', '/vehicle-links/accept', { body: { code: 'A2B3C4D0' } });
        assert.equal(bad.status, 400);

        const unknown = await t.call('POST', '/vehicle-links/accept', { body: { code: 'A2B3C4D5' } });
        assert.equal(unknown.status, 401);

        // Con el cupo en 3/min, el cuarto intento de esta IP se bloquea.
        const extra = await t.call('POST', '/vehicle-links/accept', { body: { code: 'X2B3C4D5' } });
        assert.equal(extra.status, 401);
        const blocked = await t.call('POST', '/vehicle-links/accept', { body: { code: 'A2B3C4D5' } });
        assert.equal(blocked.status, 429);
    } finally {
        await t.close();
    }
});

test('token de vínculo: solo sirve para su vehículo y rutas de vínculo', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Alcance');
        const { token: linkToken } = await (async () => {
            const { code } = await setupVehicle(t, shop);
            const res = await t.call('POST', '/vehicle-links/accept', { body: { code } });
            return { token: res.body.token };
        })();

        // No abre rutas de organización.
        const vehicles = await t.call('GET', '/vehicles', { token: linkToken, org: shop.orgId });
        assert.equal(vehicles.status, 401);
        const syncPull = await t.call('GET', '/sync/pull', { token: linkToken, org: shop.orgId });
        assert.equal(syncPull.status, 401);
        const me = await t.call('GET', '/auth/me', { token: linkToken });
        assert.equal(me.status, 401);
        const audit = await t.call('GET', '/admin/audit', { token: linkToken, org: shop.orgId });
        assert.equal(audit.status, 401);

        // Sin X-Org-Id tampoco (el org viene del token, pero /link/me no lo pide).
        const linkMe = await t.call('GET', '/link/me', { token: linkToken });
        assert.equal(linkMe.status, 200);
    } finally {
        await t.close();
    }
});

test('permisos y revocación: el propio vínculo y el admin del taller', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Revoca');
        const { vehicleId, code, linkId } = await setupVehicle(t, shop);
        const accepted = await t.call('POST', '/vehicle-links/accept', {
            body: { code, permissions: { fuel: true } },
        });
        const linkToken = accepted.body.token;

        // El vínculo cambia sus propios permisos.
        const patch = await t.call('PATCH', `/vehicle-links/${linkId}`, {
            token: linkToken, body: { permissions: { fuel: false, dtc: true } },
        });
        assert.equal(patch.status, 200);
        assert.equal(patch.body.link.permissions.fuel, false);
        assert.equal(patch.body.link.permissions.dtc, true);

        // El técnico del taller NO puede revocar (solo admin/owner, docs §8.3).
        const tech = await addMember(t.call, shop, 'technician');
        const techRevoke = await t.call('DELETE', `/vehicle-links/${linkId}`, {
            token: tech.token, org: shop.orgId,
        });
        assert.equal(techRevoke.status, 403);

        // El vínculo se revoca a sí mismo.
        const selfRevoke = await t.call('DELETE', `/vehicle-links/${linkId}`, { token: linkToken });
        assert.equal(selfRevoke.status, 200);
        assert.equal(selfRevoke.body.revoked, true);

        // El token revocado deja de funcionar (401: identidad sin vínculo activo).
        const meAfter = await t.call('GET', '/link/me', { token: linkToken });
        assert.equal(meAfter.status, 401);
        const patchAfter = await t.call('PATCH', `/vehicle-links/${linkId}`, {
            token: linkToken, body: { permissions: { fuel: true } },
        });
        assert.equal(patchAfter.status, 401);

        // El admin del taller revoca un vínculo activo; queda en la lista.
        const { code: code2, linkId: linkId2 } = await setupVehicle(t, shop);
        await t.call('POST', '/vehicle-links/accept', { body: { code: code2 } });
        const adminRevoke = await t.call('DELETE', `/vehicle-links/${linkId2}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.equal(adminRevoke.status, 200);
        const list = await t.call('GET', `/vehicle-links?vehicle=${vehicleId}`, {
            token: shop.token, org: shop.orgId,
        });
        assert.ok(list.body.items.every(l => l.status !== 'pending' || l.id !== linkId2));

        // Quedó auditoría de las acciones.
        const audit = await t.call('GET', '/admin/audit?entity=vehicle_link', {
            token: shop.token, org: shop.orgId,
        });
        const actions = audit.body.items.map(a => a.action);
        assert.ok(actions.includes('vehicle_link.create'));
        assert.ok(actions.includes('vehicle_link.accept'));
        assert.ok(actions.includes('vehicle_link.revoke'));
    } finally {
        await t.close();
    }
});

test('roles de taller: recepción no genera códigos; técnico sí; customer solo ve los suyos', async () => {
    const t = await startApp();
    try {
        const shop = await createShop(t.call, 'Taller Roles Link');
        const vehicle = await t.call('POST', '/vehicles', {
            token: shop.token, org: shop.orgId, body: vehicleBody(),
        });
        const other = await t.call('POST', '/vehicles', {
            token: shop.token, org: shop.orgId, body: vehicleBody(),
        });
        const reception = await addMember(t.call, shop, 'reception');
        const tech = await addMember(t.call, shop, 'technician');

        const no = await t.call('POST', `/vehicles/${vehicle.body.vehicle.id}/pairing-code`, {
            token: reception.token, org: shop.orgId,
        });
        assert.equal(no.status, 403);
        const yes = await t.call('POST', `/vehicles/${vehicle.body.vehicle.id}/pairing-code`, {
            token: tech.token, org: shop.orgId,
        });
        assert.equal(yes.status, 200);
        await t.call('POST', `/vehicles/${other.body.vehicle.id}/pairing-code`, {
            token: shop.token, org: shop.orgId,
        });

        // Un member 'customer' real solo ve los vínculos de SUS vehículos.
        const customer = await addCustomerUser(t.store, shop.orgId, { email: 'cliente-l@correo.test' });
        await t.call('PATCH', `/vehicles/${vehicle.body.vehicle.id}`, {
            token: shop.token, org: shop.orgId, body: { customerId: customer.customerId },
        });
        const login = await t.call('POST', '/auth/login', {
            body: { email: 'cliente-l@correo.test', password: 'clave-cliente-1' },
        });
        const own = await t.call('GET', '/vehicle-links', {
            token: login.body.token, org: shop.orgId,
        });
        assert.equal(own.body.items.length, 1);
        assert.equal(own.body.items[0].vehicleId, vehicle.body.vehicle.id);
    } finally {
        await t.close();
    }
});

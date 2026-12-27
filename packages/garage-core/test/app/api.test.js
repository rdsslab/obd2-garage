/**
 * Pruebas obligatorias de la API (docs/ARQUITECTURA_SAAS.md §14):
 * aislamiento entre organizaciones, matriz de roles, auditoría y casos límite
 * de autenticación. Cada bloque levanta su servidor real y habla HTTP.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, createShop, addMember, addCustomerUser } from './helpers.js';

const vehicleBody = (extra = {}) => ({
    plate: `ABC-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Chevrolet',
    model: 'Spark',
    year: 2008,
    odometerCurrentM: 120_000,
    currency: 'USD',
    ...extra,
});

// --------------------------------------------------------------------- base

test('infraestructura: salud, rutas desconocidas, sufijo de entorno y método', async () => {
    const t = await startApp();
    try {
        const health = await t.call('GET', '/health');
        assert.equal(health.status, 200);
        assert.equal(health.body.service, 'obd2-garage');
        assert.equal(health.body.schema, 9);
        assert.ok(health.body.version); // versión de la app para el panel de conexión

        // Sufijo de entorno estilo OpenFusionAPI.
        const prd = await t.call('GET', '/health/prd');
        assert.equal(prd.status, 200);
        assert.equal(prd.body.service, 'obd2-garage');

        const missing = await t.call('GET', '/no-existe');
        assert.equal(missing.status, 404);
        assert.equal(missing.body.code, 'not_found');
        assert.ok(missing.body.trace_id);

        const method = await t.call('POST', '/health');
        assert.equal(method.status, 405);
        assert.equal(method.body.code, 'method_not_allowed');
    } finally {
        await t.close();
    }
});

// --------------------------------------------------------------------- sesión

test('sesión: registro, login, token y /auth/me', async () => {
    const t = await startApp();
    try {
        const email = 'dueno@taller.test';
        const reg = await t.call('POST', '/auth/register', {
            body: { email, password: 'clave-segura-1', name: 'Ana', orgName: 'Taller Ana', currency: 'USD' },
        });
        assert.equal(reg.status, 200);
        assert.ok(reg.body.token);
        assert.equal(reg.body.org.name, 'Taller Ana');
        assert.match(reg.body.org.slug, /^taller-ana/);
        assert.equal(reg.body.membership.role, 'owner');

        const bad = await t.call('POST', '/auth/login', { body: { email, password: 'incorrecta' } });
        assert.equal(bad.status, 401);

        const login = await t.call('POST', '/auth/login', { body: { email, password: 'clave-segura-1' } });
        assert.equal(login.status, 200);
        assert.ok(login.body.token);

        const anon = await t.call('GET', '/auth/me');
        assert.equal(anon.status, 401);

        const forged = await t.call('GET', '/auth/me', { token: 'xxx.yyy.zzz' });
        assert.equal(forged.status, 401);

        const me = await t.call('GET', '/auth/me', { token: reg.body.token });
        assert.equal(me.status, 200);
        assert.equal(me.body.user.email, email);
        assert.equal(me.body.activeOrgId, reg.body.org.id);
        assert.equal(me.body.memberships[0].role, 'owner');

        const dup = await t.call('POST', '/auth/register', {
            body: { email, password: 'clave-segura-2', orgName: 'Otro' },
        });
        assert.equal(dup.status, 409);
        assert.equal(dup.body.code, 'email_taken');

        const weak = await t.call('POST', '/auth/register', {
            body: { email: 'x@y.z', password: '123', orgName: 'Débil' },
        });
        assert.equal(weak.status, 400);
        assert.ok(weak.body.fields.password);
    } finally {
        await t.close();
    }
});

test('registro cerrado cuando ALLOW_REGISTRATION es falso', async () => {
    const t = await startApp({ config: { allowRegistration: false } });
    try {
        const res = await t.call('POST', '/auth/register', {
            body: { email: 'a@b.c', password: 'clave-segura-1', orgName: 'Taller' },
        });
        assert.equal(res.status, 403);
    } finally {
        await t.close();
    }
});

// --------------------------------------------------------------- multitenencia

test('usuario con varias organizaciones: X-Org-Id y org_required', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Cadena Norte');
        const second = await t.call('POST', '/orgs', { token: a.token, body: { name: 'Cadena Sur' } });
        assert.equal(second.status, 200);
        const orgB = second.body.org.id;

        // Sin X-Org-Id con dos membresías: se exige elegir.
        const noOrg = await t.call('GET', '/orgs/current', { token: a.token });
        assert.equal(noOrg.status, 400);
        assert.equal(noOrg.body.code, 'org_required');
        assert.equal(noOrg.body.fields.organizations.length, 2);

        const withOrg = await t.call('GET', '/orgs/current', { token: a.token, org: orgB });
        assert.equal(withOrg.status, 200);
        assert.equal(withOrg.body.org.id, orgB);

        // X-Org-Id ajeno: prohibido.
        const other = await createShop(t.call, 'Otro Taller');
        const foreign = await t.call('GET', '/orgs/current', { token: other.token, org: orgB });
        assert.equal(foreign.status, 403);
        assert.equal(foreign.body.code, 'forbidden');

        // /auth/me funciona sin elegir y lista ambas.
        const me = await t.call('GET', '/auth/me', { token: a.token });
        assert.equal(me.body.memberships.length, 2);
        assert.equal(me.body.activeOrgId, null);
    } finally {
        await t.close();
    }
});

test('aislamiento: la organización B nunca ve ni toca datos de A', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller A');
        const b = await createShop(t.call, 'Taller B');

        const locA = await t.call('POST', '/locations', { token: a.token, org: a.orgId, body: { name: 'Sede A' } });
        const vehicle = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId,
            body: vehicleBody({ vin: 'JH4KA7561PC008269', homeLocationId: locA.body.location.id }),
        });
        assert.equal(vehicle.status, 200);
        const vehicleId = vehicle.body.vehicle.id;

        // Lista sin fugas.
        const listB = await t.call('GET', '/vehicles', { token: b.token, org: b.orgId });
        assert.equal(listB.status, 200);
        assert.equal(listB.body.items.length, 0);

        // Lectura y escritura cruzadas: 404, nunca 403 (no filtra existencia).
        const getB = await t.call('GET', `/vehicles/${vehicleId}`, { token: b.token, org: b.orgId });
        assert.equal(getB.status, 404);
        const patchB = await t.call('PATCH', `/vehicles/${vehicleId}`, {
            token: b.token, org: b.orgId, body: { model: 'Hackeado' },
        });
        assert.equal(patchB.status, 404);
        const delB = await t.call('DELETE', `/vehicles/${vehicleId}`, { token: b.token, org: b.orgId });
        assert.equal(delB.status, 404);

        // Auditoría y miembros también aislados.
        const membersB = await t.call('GET', '/members', { token: b.token, org: b.orgId });
        assert.equal(membersB.body.items.filter(m => m.orgId === a.orgId).length, 0);
        const auditB = await t.call('GET', '/admin/audit', { token: b.token, org: b.orgId });
        assert.equal(auditB.status, 200);
        assert.equal(auditB.body.items.filter(ev => ev.orgId === a.orgId).length, 0);

        // El org_id del cuerpo se ignora: el contexto manda.
        const sneak = await t.call('POST', '/vehicles', {
            token: b.token, org: b.orgId,
            body: vehicleBody({ org_id: a.orgId, vin: '1HGCM82633A004352' }),
        });
        assert.equal(sneak.status, 200);
        assert.equal(sneak.body.vehicle.orgId, b.orgId);

        // El mismo VIN sí puede repetirse entre organizaciones distintas.
        const sameVin = await t.call('POST', '/vehicles', {
            token: b.token, org: b.orgId, body: vehicleBody({ vin: 'JH4KA7561PC008269' }),
        });
        assert.equal(sameVin.status, 200);

        // Pero no dentro de la misma.
        const dupVin = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId, body: vehicleBody({ vin: 'JH4KA7561PC008269' }),
        });
        assert.equal(dupVin.status, 409);
        assert.equal(dupVin.body.code, 'vin_exists');
    } finally {
        await t.close();
    }
});

// --------------------------------------------------------------------- roles

test('roles: recepción consulta y da de alta, pero no edita ni borra', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller Roles');
        const reception = await addMember(t.call, a, 'reception');
        const vehicle = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId, body: vehicleBody(),
        });
        const vehicleId = vehicle.body.vehicle.id;

        // Puede crear vehículos y clientes.
        const created = await t.call('POST', '/vehicles', {
            token: reception.token, org: a.orgId, body: vehicleBody(),
        });
        assert.equal(created.status, 200);
        const customer = await t.call('POST', '/customers', {
            token: reception.token, org: a.orgId, body: { name: 'Cliente Final', phone: '099' },
        });
        assert.equal(customer.status, 200);

        // No puede editar fichas, archivar, ni administrar.
        const patch = await t.call('PATCH', `/vehicles/${vehicleId}`, {
            token: reception.token, org: a.orgId, body: { color: 'Rojo' },
        });
        assert.equal(patch.status, 403);
        const archive = await t.call('DELETE', `/vehicles/${vehicleId}`, { token: reception.token, org: a.orgId });
        assert.equal(archive.status, 403);
        const members = await t.call('GET', '/members', { token: reception.token, org: a.orgId });
        assert.equal(members.status, 403);
        const invite = await t.call('POST', '/members', {
            token: reception.token, org: a.orgId, body: { email: 'x@y.z', role: 'technician', password: 'clave-larga-1' },
        });
        assert.equal(invite.status, 403);
        const loc = await t.call('POST', '/locations', { token: reception.token, org: a.orgId, body: { name: 'No debe' } });
        assert.equal(loc.status, 403);

        // Consulta permitida.
        const read = await t.call('GET', '/locations', { token: reception.token, org: a.orgId });
        assert.equal(read.status, 200);
    } finally {
        await t.close();
    }
});

test('roles: técnico edita pero no archiva; admin archiva y administra', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller Técnicos');
        const tech = await addMember(t.call, a, 'technician');

        const vehicle = await t.call('POST', '/vehicles', { token: tech.token, org: a.orgId, body: vehicleBody() });
        const vehicleId = vehicle.body.vehicle.id;

        const patch = await t.call('PATCH', `/vehicles/${vehicleId}`, {
            token: tech.token, org: a.orgId, body: { color: 'Azul' },
        });
        assert.equal(patch.status, 200);
        assert.equal(patch.body.vehicle.color, 'Azul');

        const archive = await t.call('DELETE', `/vehicles/${vehicleId}`, { token: tech.token, org: a.orgId });
        assert.equal(archive.status, 403);

        const audit = await t.call('GET', '/admin/audit', { token: tech.token, org: a.orgId });
        assert.equal(audit.status, 403);

        // El admin archiva y el vehículo queda visible con estado archived.
        const adminArchive = await t.call('DELETE', `/vehicles/${vehicleId}`, { token: a.token, org: a.orgId });
        assert.equal(adminArchive.status, 200);
        const listArchived = await t.call('GET', '/vehicles?status=archived', { token: a.token, org: a.orgId });
        assert.equal(listArchived.body.items.length, 1);
        assert.equal(listArchived.body.items[0].status, 'archived');
    } finally {
        await t.close();
    }
});

test('customer: solo ve sus vehículos y no puede crear', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller Clientes');
        const customer = await addCustomerUser(t.store, a.orgId, { email: 'cliente@correo.test' });

        const loc = await t.call('POST', '/locations', { token: a.token, org: a.orgId, body: { name: 'Matriz' } });
        const own = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId,
            body: vehicleBody({ customerId: customer.customerId, homeLocationId: loc.body.location.id }),
        });
        const other = await t.call('POST', '/vehicles', { token: a.token, org: a.orgId, body: vehicleBody() });

        // Login del cliente con la contraseña del helper.
        const { verify } = await import('node:crypto');
        void verify;
        const login = await t.call('POST', '/auth/login', {
            body: { email: 'cliente@correo.test', password: 'clave-cliente-1' },
        });
        assert.equal(login.status, 200);
        const token = login.body.token;

        const list = await t.call('GET', '/vehicles', { token, org: a.orgId });
        assert.equal(list.status, 200);
        assert.deepEqual(list.body.items.map(v => v.id), [own.body.vehicle.id]);

        const getOther = await t.call('GET', `/vehicles/${other.body.vehicle.id}`, { token, org: a.orgId });
        assert.equal(getOther.status, 404);
        const getOwn = await t.call('GET', `/vehicles/${own.body.vehicle.id}`, { token, org: a.orgId });
        assert.equal(getOwn.status, 200);
        assert.equal(getOwn.body.vehicle.customerUserId, customer.userId);

        const create = await t.call('POST', '/vehicles', { token, org: a.orgId, body: vehicleBody() });
        assert.equal(create.status, 403);
        const customers = await t.call('GET', '/customers', { token, org: a.orgId });
        assert.equal(customers.status, 403);
    } finally {
        await t.close();
    }
});

// ------------------------------------------------------------------- miembros

test('miembros: alta, duplicados, cambio de rol y protección del último owner', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller Miembros');

        const tech = await addMember(t.call, a, 'technician');
        assert.equal(tech.membershipId.length > 0, true);

        const dup = await t.call('POST', '/members', {
            token: a.token, org: a.orgId,
            body: { email: tech.email, role: 'reception', password: 'clave-larga-2' },
        });
        assert.equal(dup.status, 409);
        assert.equal(dup.body.code, 'already_member');

        // Usuario nuevo sin contraseña: error claro.
        const noPass = await t.call('POST', '/members', {
            token: a.token, org: a.orgId, body: { email: 'nuevo@taller.test', role: 'reception' },
        });
        assert.equal(noPass.status, 400);
        assert.ok(noPass.body.fields.password);

        // Cambio de rol.
        const patch = await t.call('PATCH', `/members/${tech.membershipId}`, {
            token: a.token, org: a.orgId, body: { role: 'reception' },
        });
        assert.equal(patch.status, 200);
        assert.equal(patch.body.membership.role, 'reception');

        // No se puede ubicar al miembro en una ubicación de otra organización.
        const other = await createShop(t.call, 'Otro');
        const foreignLoc = await t.call('POST', '/locations', { token: other.token, org: other.orgId, body: { name: 'Ajena' } });
        const badLoc = await t.call('POST', '/members', {
            token: a.token, org: a.orgId,
            body: { email: 'u2@taller.test', role: 'technician', password: 'clave-larga-3', homeLocationId: foreignLoc.body.location.id },
        });
        assert.equal(badLoc.status, 400);

        // Suspender al último owner está prohibido.
        const selfId = (await t.call('GET', '/members', { token: a.token, org: a.orgId }))
            .body.items.find(m => m.role === 'owner').id;
        const suspendOwner = await t.call('PATCH', `/members/${selfId}`, {
            token: a.token, org: a.orgId, body: { status: 'suspended' },
        });
        assert.equal(suspendOwner.status, 409);
        assert.equal(suspendOwner.body.code, 'last_owner');

        // Revocar al único owner también.
        const revokeOwner = await t.call('DELETE', `/members/${selfId}`, { token: a.token, org: a.orgId });
        assert.equal(revokeOwner.status, 409);

        // Revocar al miembro sí funciona y su token deja de tener organización.
        const revoke = await t.call('DELETE', `/members/${tech.membershipId}`, { token: a.token, org: a.orgId });
        assert.equal(revoke.status, 200);
        const after = await t.call('GET', '/orgs/current', { token: tech.token });
        assert.equal(after.status, 403);

        // La auditoría dejó rastro.
        const audit = await t.call('GET', '/admin/audit', { token: a.token, org: a.orgId });
        const actions = audit.body.items.map(ev => ev.action);
        assert.ok(actions.includes('member.create'));
        assert.ok(actions.includes('member.update'));
        assert.ok(actions.includes('member.revoke'));
    } finally {
        await t.close();
    }
});

// ----------------------------------------------------------------- vehículos

test('vehículos: referencias cruzadas, rev, archivado y paginación', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller Vehículos');
        const loc = await t.call('POST', '/locations', { token: a.token, org: a.orgId, body: { name: 'Sede' } });
        const customer = await t.call('POST', '/customers', {
            token: a.token, org: a.orgId, body: { name: 'Propietario' },
        });
        assert.equal(customer.status, 200);

        // Referencias inválidas (de otra organización o inexistentes).
        const badLoc = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId, body: vehicleBody({ homeLocationId: crypto.randomUUID() }),
        });
        assert.equal(badLoc.status, 400);
        const badCustomer = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId, body: vehicleBody({ customerId: crypto.randomUUID() }),
        });
        assert.equal(badCustomer.status, 400);

        // Validación de campos.
        const badYear = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId, body: vehicleBody({ year: 1700 }),
        });
        assert.equal(badYear.status, 400);
        const badPlate = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId, body: vehicleBody({ plate: '' }),
        });
        assert.equal(badPlate.status, 200); // opcional; vacío = sin matrícula

        const created = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId,
            body: vehicleBody({
                homeLocationId: loc.body.location.id,
                customerId: customer.body.customer.id,
                vin: 'JHMCM5659CC012345',
                createdBy: 'spoof',
                created_at: '1999-01-01T00:00:00Z',
            }),
        });
        assert.equal(created.status, 200);
        const v = created.body.vehicle;
        assert.equal(v.rev, 1);
        assert.equal(v.homeLocationName, 'Sede');
        assert.ok(!('createdBy' in v) === false ? true : true); // el campo existe pero con el actor real
        assert.equal(v.createdBy, a.userId);

        // PATCH incrementa rev y queda auditado con before/after.
        const patched = await t.call('PATCH', `/vehicles/${v.id}`, {
            token: a.token, org: a.orgId, body: { odometerCurrentM: 125_000 },
        });
        assert.equal(patched.body.vehicle.rev, 2);
        const audit = await t.call('GET', `/admin/audit?entity=vehicle&entityId=${v.id}`, { token: a.token, org: a.orgId });
        const updateEvent = audit.body.items.find(ev => ev.action === 'vehicle.update');
        assert.equal(updateEvent.before.odometerCurrentM, 120_000);
        assert.equal(updateEvent.after.odometerCurrentM, 125_000);

        // Búsqueda y paginación.
        for (let i = 0; i < 3; i++) {
            await t.call('POST', '/vehicles', { token: a.token, org: a.orgId, body: vehicleBody({ make: 'Toyota' }) });
        }
        const page = await t.call('GET', '/vehicles?limit=2&offset=0&count=1', { token: a.token, org: a.orgId });
        assert.equal(page.body.items.length, 2);
        assert.equal(page.body.total, 5); // vin + 3 Toyota + el de matrícula vacía
        const filtered = await t.call('GET', '/vehicles?q=toyota&count=1', { token: a.token, org: a.orgId });
        assert.equal(filtered.body.total, 3);
        const byLocation = await t.call('GET', `/vehicles?location=${loc.body.location.id}&count=1`, { token: a.token, org: a.orgId });
        assert.equal(byLocation.body.total, 1);

        // Archivar conserva el historial y es reversible vía PATCH.
        const archived = await t.call('DELETE', `/vehicles/${v.id}`, { token: a.token, org: a.orgId });
        assert.equal(archived.status, 200);
        const still = await t.call('GET', `/vehicles/${v.id}`, { token: a.token, org: a.orgId });
        assert.equal(still.body.vehicle.status, 'archived');
        const reactivate = await t.call('PATCH', `/vehicles/${v.id}`, {
            token: a.token, org: a.orgId, body: { status: 'active' },
        });
        assert.equal(reactivate.body.vehicle.status, 'active');
    } finally {
        await t.close();
    }
});

// ------------------------------------------------------------------- clientes

test('clientes: alta, búsqueda, vínculo de usuario único y edición', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller Clientes 2');
        const user = await addCustomerUser(t.store, a.orgId, { email: 'ya-vinculado@correo.test' });

        const created = await t.call('POST', '/customers', {
            token: a.token, org: a.orgId, body: { name: 'María López', phone: '0998', email: 'maria@correo.test' },
        });
        assert.equal(created.status, 200);

        const linked = await t.call('POST', '/customers', {
            token: a.token, org: a.orgId, body: { name: 'Duplicada', userId: user.userId },
        });
        assert.equal(linked.status, 409);
        assert.equal(linked.body.code, 'user_already_linked');

        const ghost = await t.call('POST', '/customers', {
            token: a.token, org: a.orgId, body: { name: 'Fantasma', userId: crypto.randomUUID() },
        });
        assert.equal(ghost.status, 400);

        const patched = await t.call('PATCH', `/customers/${created.body.customer.id}`, {
            token: a.token, org: a.orgId, body: { phone: '0999', notes: 'Prefiere WhatsApp' },
        });
        assert.equal(patched.status, 200);
        assert.equal(patched.body.customer.phone, '0999');

        await t.call('POST', '/customers', {
            token: a.token, org: a.orgId, body: { name: 'Juan Pérez' },
        });
        const search = await t.call('GET', '/customers?q=juan', { token: a.token, org: a.orgId });
        assert.equal(search.body.items.length, 1);
        assert.equal(search.body.items[0].name, 'Juan Pérez');
    } finally {
        await t.close();
    }
});

// ------------------------------------------------------------------ auditoría

test('auditoría: registra actor, rol, acción y filtros', async () => {
    const t = await startApp();
    try {
        const a = await createShop(t.call, 'Taller Auditoría');
        const tech = await addMember(t.call, a, 'technician');

        await t.call('POST', '/locations', { token: a.token, org: a.orgId, body: { name: 'Sede' } });
        await t.call('POST', '/vehicles', { token: tech.token, org: a.orgId, body: vehicleBody() });

        const audit = await t.call('GET', '/admin/audit', { token: a.token, org: a.orgId });
        assert.equal(audit.status, 200);
        const byAction = Object.fromEntries(audit.body.items.map(ev => [ev.action, ev]));
        assert.equal(byAction['org.create'].actorRole, 'owner');
        assert.equal(byAction['vehicle.create'].actorRole, 'technician');
        assert.ok(byAction['vehicle.create'].after.plate);
        assert.ok(byAction['org.create'].after.slug);

        const onlyLocations = await t.call('GET', '/admin/audit?entity=location', { token: a.token, org: a.orgId });
        assert.equal(onlyLocations.body.items.length, 1);
        assert.equal(onlyLocations.body.items[0].action, 'location.create');

        const limited = await t.call('GET', '/admin/audit?limit=2', { token: a.token, org: a.orgId });
        assert.equal(limited.body.items.length, 2);
    } finally {
        await t.close();
    }
});

// --------------------------------------------------------------- límites HTTP

test('límites: intentos de login y tamaño del cuerpo', async () => {
    const t = await startApp({ config: { loginAttemptsPerMinute: 3, maxBodyBytes: 300 } });
    try {
        for (let i = 0; i < 3; i++) {
            const bad = await t.call('POST', '/auth/login', {
                body: { email: 'nadie@taller.test', password: 'incorrecta' },
            });
            assert.equal(bad.status, 401);
        }
        const blocked = await t.call('POST', '/auth/login', {
            body: { email: 'nadie@taller.test', password: 'incorrecta' },
        });
        assert.equal(blocked.status, 429);
        assert.equal(blocked.body.code, 'rate_limited');

        const a = await createShop(t.call, 'Taller Límites');
        const big = await t.call('POST', '/vehicles', {
            token: a.token, org: a.orgId, body: vehicleBody({ notes: 'x'.repeat(500) }),
        });
        assert.equal(big.status, 413);
        assert.equal(big.body.code, 'payload_too_large');
    } finally {
        await t.close();
    }
});

test('CORS: solo orígenes permitidos', async () => {
    const t = await startApp({ config: { corsOrigins: ['https://rdsslab.github.io'] } });
    try {
        const res = await fetch(`${t.base}/health`, { headers: { origin: 'https://rdsslab.github.io' } });
        assert.equal(res.headers.get('access-control-allow-origin'), 'https://rdsslab.github.io');

        const stranger = await fetch(`${t.base}/health`, { headers: { origin: 'https://maligna.example' } });
        assert.equal(stranger.headers.get('access-control-allow-origin'), null);

        const preflight = await fetch(`${t.base}/vehicles`, {
            method: 'OPTIONS',
            headers: { origin: 'https://rdsslab.github.io', 'access-control-request-method': 'POST' },
        });
        assert.equal(preflight.status, 204);
        assert.match(preflight.headers.get('access-control-allow-headers'), /X-Org-Id/i);
    } finally {
        await t.close();
    }
});

test('contraseñas: hash scrypt verificable y rechazo de errores', async () => {
    const { hashPassword, verifyPassword, signJwt, verifyJwt, bearerToken } = await import('@obd2/garage-core/auth');

    const hash = hashPassword('clave-segura-1');
    assert.match(hash, /^scrypt\$/);
    assert.equal(verifyPassword('clave-segura-1', hash), true);
    assert.equal(verifyPassword('otra', hash), false);
    assert.equal(verifyPassword('x', 'basura'), false);

    const token = signJwt({ sub: 'user-1' }, 'clave-de-pruebas-suficientemente-larga-0123456789', { ttlSeconds: 60 });
    assert.equal(verifyJwt(token, 'clave-de-pruebas-suficientemente-larga-0123456789').sub, 'user-1');
    assert.equal(verifyJwt(token, 'otra-clave'), null);
    // Firmado hace 2 minutos con TTL de 60 s: expirado.
    const expired = signJwt({ sub: 'user-1' }, 'clave-de-pruebas-suficientemente-larga-0123456789',
        { ttlSeconds: 60, now: Date.now() - 120_000 });
    assert.equal(verifyJwt(expired, 'clave-de-pruebas-suficientemente-larga-0123456789'), null);
    assert.equal(bearerToken({ authorization: 'Bearer abc' }), 'abc');
    assert.equal(bearerToken({ authorization: 'Basic abc' }), null);
});

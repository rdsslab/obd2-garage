import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ROLES, capabilitiesOf, can, assertCan,
    canMutateCost, canEditCost, canDeleteCost,
    resolveActiveMembership, canAccessVehicle, isManagement,
} from '../src/roles.js';

test('los cinco roles existen y son la única fuente de verdad', () => {
    assert.deepEqual(ROLES, ['owner', 'admin', 'technician', 'reception', 'customer']);
});

test('matriz de permisos por rol', () => {
    // Owner: todo el negocio, facturación y purga.
    for (const cap of ['org.delete', 'purge', 'billing.manage', 'member.manage', 'catalog.manage', 'audit.read']) {
        assert.equal(can('owner', cap), true, `owner debería poder ${cap}`);
    }
    // Admin: todo lo de negocio, pero no borrar la organización ni facturar.
    assert.equal(can('admin', 'member.manage'), true);
    assert.equal(can('admin', 'org.delete'), false);
    assert.equal(can('admin', 'billing.manage'), false);
    // Técnico: crea y edita vehículos, no administra.
    assert.equal(can('technician', 'vehicle.create'), true);
    assert.equal(can('technician', 'vehicle.update'), true);
    assert.equal(can('technician', 'vehicle.archive'), false);
    assert.equal(can('technician', 'member.manage'), false);
    assert.equal(can('technician', 'catalog.manage'), false);
    // Recepción: alta y consulta, sin editar fichas ni borrar.
    assert.equal(can('reception', 'vehicle.create'), true);
    assert.equal(can('reception', 'customer.create'), true);
    assert.equal(can('reception', 'vehicle.update'), false);
    assert.equal(can('reception', 'vehicle.archive'), false);
    // Customer: lectura de sus vehículos y subida de datos, nada de gestión.
    assert.equal(can('customer', 'vehicle.read'), true);
    assert.equal(can('customer', 'vehicle.create'), false);
    assert.equal(can('customer', 'dtc.write'), true);
    assert.equal(can('customer', 'recording.write'), true);
    assert.equal(can('customer', 'member.read'), false);
    assert.equal(can('customer', 'customer.read'), false);
});

test('los roles desconocidos no tienen ninguna capacidad', () => {
    assert.deepEqual(capabilitiesOf('root'), []);
    assert.equal(can('superuser', 'purge'), false);
    assert.equal(can(null, 'vehicle.read'), false);
    assert.equal(isManagement('technician'), false);
});

test('assertCan lanza 403 con código forbidden', () => {
    let thrown = null;
    try { assertCan('reception', 'purge'); } catch (error) { thrown = error; }
    assert.ok(thrown instanceof Error, 'debería lanzar');
    assert.equal(thrown.status, 403);
    assert.equal(thrown.code, 'forbidden');
    assert.doesNotThrow(() => assertCan('owner', 'purge'));
});

test('regla de costos: solo autor o admin/owner', () => {
    // Propio: el técnico puede.
    assert.equal(canEditCost({ role: 'technician', actorId: 'u1', authorId: 'u1' }), true);
    // De otro: no.
    assert.equal(canDeleteCost({ role: 'technician', actorId: 'u1', authorId: 'u2' }), false);
    // Sin actor no hay autoría demostrable.
    assert.equal(canMutateCost({ role: 'technician', authorId: 'u1' }), false);
    // Owner/admin siempre; reception/customer nunca.
    assert.equal(canMutateCost({ role: 'admin', actorId: 'x', authorId: 'u2' }), true);
    assert.equal(canMutateCost({ role: 'owner', authorId: 'u2' }), true);
    assert.equal(canMutateCost({ role: 'reception', actorId: 'u1', authorId: 'u1' }), false);
    assert.equal(canMutateCost({ role: 'customer', actorId: 'u1', authorId: 'u1' }), false);
    assert.equal(canMutateCost({ role: 'desconocido' }), false);
});

test('resolveActiveMembership: organización pedida, única o conflicto', () => {
    const ms = [
        { orgId: 'org-a', status: 'active', role: 'technician' },
        { orgId: 'org-b', status: 'active', role: 'owner' },
        { orgId: 'org-c', status: 'suspended', role: 'admin' },
    ];

    // Con X-Org-Id válido se usa esa membresía.
    assert.deepEqual(resolveActiveMembership(ms, 'org-b'), { membership: ms[1] });
    // Con una organización ajena, prohibido.
    assert.deepEqual(resolveActiveMembership(ms, 'otra'), { error: 'forbidden', memberships: ms.slice(0, 2) });
    // Una sola membresía se resuelve sola.
    assert.deepEqual(resolveActiveMembership([ms[0]]), { membership: ms[0] });
    // Varias sin X-Org-Id: el cliente debe elegir.
    assert.deepEqual(resolveActiveMembership(ms).error, 'required');
    // Sin membresías activas: prohibido.
    assert.deepEqual(resolveActiveMembership([{ orgId: 'x', status: 'suspended' }]), { error: 'forbidden', memberships: [] });
    assert.deepEqual(resolveActiveMembership(null), { error: 'forbidden', memberships: [] });
});

test('canAccessVehicle: el cliente solo ve los suyos', () => {
    const actor = { role: 'customer', userId: 'cu-1' };
    assert.equal(canAccessVehicle(actor, { customerUserId: 'cu-1' }), true);
    assert.equal(canAccessVehicle(actor, { linkedUserIds: ['cu-1'] }), true);
    assert.equal(canAccessVehicle(actor, { customerUserId: 'otro', linkedUserIds: [] }), false);
    assert.equal(canAccessVehicle({ role: 'customer' }, { customerUserId: 'cu-1' }), false);

    // Los roles del taller ven toda la organización.
    assert.equal(canAccessVehicle({ role: 'reception' }, {}), true);
    assert.equal(canAccessVehicle({ role: 'technician' }, { customerUserId: 'otro' }), true);
    assert.equal(canAccessVehicle({ role: 'root' }, {}), false);
});

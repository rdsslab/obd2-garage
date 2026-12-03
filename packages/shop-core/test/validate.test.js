import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ValidationError, validate, withDefaults, slugify, normalizeEmail,
    isIsoTimestamp, toIsoTimestamp,
} from '../src/validate.js';
import {
    ORG_CREATE, VEHICLE_CREATE, MEMBER_CREATE, LOGIN,
} from '../src/schemas.js';

const spec = {
    name: { type: 'string', required: true, min: 2, max: 10 },
    note: { type: 'string', max: 5, nullable: true },
    year: { type: 'integer', min: 1900, max: 2100 },
    active: { type: 'boolean' },
    kind: { type: 'enum', values: ['a', 'b'] },
};

test('valida, normaliza e ignora campos desconocidos', () => {
    const data = validate(spec, {
        name: '  Taller Uno  ',
        year: '2024',
        active: true,
        kind: 'a',
        org_id: 'org-atacante',
        extra: 'x',
    });
    assert.deepEqual(data, { name: 'Taller Uno', year: 2024, active: true, kind: 'a' });
});

test('acumula errores por campo y reporta obligatorios', () => {
    try {
        validate(spec, { name: 'x', year: 1800, kind: 'z', note: 'demasiado largo' });
        assert.fail('debería lanzar');
    } catch (error) {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.status, 400);
        assert.equal(error.code, 'validation');
        assert.match(error.fields.name, /al menos/);
        assert.match(error.fields.year, /≥/);
        assert.match(error.fields.kind, /uno de/);
        assert.match(error.fields.note, /superar/);
    }
});

test('requerido frente a opcional y nullable', () => {
    const fields = {};
    try {
        validate({ name: spec.name, note: spec.note }, {});
        assert.fail('debería lanzar');
    } catch (error) {
        Object.assign(fields, error.fields);
    }
    assert.match(fields.name, /obligatorio/);
    assert.equal(fields.note, undefined);

    // null en campo nullable se conserva; en no nullable se omite.
    assert.deepEqual(validate({ note: spec.note }, { note: null }), { note: null });
    assert.deepEqual(validate({ name: spec.name }, { name: 'Ok', year: null }), { name: 'Ok' });
});

test('modo partial: solo los campos presentes y exige al menos uno', () => {
    assert.deepEqual(validate(spec, { active: false }, { partial: true }), { active: false });
    assert.throws(() => validate(spec, { nota: 'nada' }, { partial: true }), ValidationError);
    const empty = (() => { try { validate(spec, {}); return null; } catch (error) { return error; } })();
    assert.ok(empty instanceof ValidationError);
    assert.match(empty.fields.name, /obligatorio/);
});

test('tipos especializados: email, currency, timezone, uuid, timestamp, vin', () => {
    const s = {
        mail: { type: 'email' },
        cur: { type: 'currency' },
        tz: { type: 'timezone' },
        id: { type: 'uuid' },
        at: { type: 'timestamp' },
        vin: { type: 'vin', nullable: true },
    };
    const data = validate(s, {
        mail: '  Juan@Example.COM ',
        cur: 'usd',
        tz: 'America/Guayaquil',
        id: '0193A2B4-C1D2-7E3F-8A4B-5C6D7E8F9A0B'.toLowerCase(),
        at: '2026-12-03T14:00:00Z',
        vin: 'jhmcm5659cc012345',
    });
    assert.deepEqual(data, {
        mail: 'juan@example.com',
        cur: 'USD',
        tz: 'America/Guayaquil',
        id: '0193a2b4-c1d2-7e3f-8a4b-5c6d7e8f9a0b',
        at: '2026-12-03T14:00:00.000Z',
        vin: 'JHMCM5659CC012345',
    });

    const bad = (() => { try { validate(s, { mail: 'no-mail', cur: 'USDX', tz: 'x y', id: 'abc', at: 'ayer', vin: 'I O Q' }); return null; } catch (error) { return error; } })();
    assert.ok(bad instanceof ValidationError);
    for (const key of ['mail', 'cur', 'tz', 'id', 'at', 'vin']) {
        assert.ok(bad.fields[key], `debería marcar el campo ${key}`);
    }
});

test('el cuerpo debe ser un objeto', () => {
    for (const input of ['texto', [], null, 42]) {
        const error = (() => { try { validate(spec, input); return null; } catch (e) { return e; } })();
        assert.ok(error instanceof ValidationError, `${typeof input} debería lanzar`);
        assert.match(String(error.fields._), /objeto/);
    }
});

test('especificaciones de entidad listas para usar', () => {
    const org = validate(ORG_CREATE, { name: 'Mi Taller', currency: 'usd', units: 'metric' });
    assert.equal(org.name, 'Mi Taller');
    assert.equal(org.currency, 'USD');

    const vehicle = validate(VEHICLE_CREATE, {
        plate: 'abc123', year: 2008, odometerCurrentM: 12, make: 'Chevrolet',
    }, { partial: true });
    assert.equal(vehicle.plate, 'ABC123');

    const member = validate(MEMBER_CREATE, {
        email: 'Tec@taller.ec', role: 'technician', password: 'secreta123',
    });
    assert.equal(member.email, 'tec@taller.ec');

    assert.equal(validate(LOGIN, { email: 'a@b.co', password: ' x ' }).password, ' x ');
});

test('utilidades: slug, correo, fechas', () => {
    assert.equal(slugify('Taller El Motor Élite'), 'taller-el-motor-elite');
    assert.equal(normalizeEmail(' A@B.CO '), 'a@b.co');
    assert.equal(isIsoTimestamp('2026-12-03T14:00:00Z'), true);
    assert.equal(isIsoTimestamp('2026-12-03 14:00:00'), false);
    assert.equal(toIsoTimestamp(0), new Date(0).toISOString());
    assert.equal(toIsoTimestamp('nada'), null);
    assert.equal(withDefaults({ a: 1 }, { b: 2 }).b, 2);
    assert.equal(withDefaults({ a: 1 }, { a: 2 }).a, 1);
});

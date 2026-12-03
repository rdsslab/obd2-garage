/**
 * Especificaciones de entrada por entidad.
 *
 * Se comparten entre el servidor y (en la siguiente entrega) los formularios
 * de la PWA de taller, para que las reglas no se dupliquen. Los nombres siguen
 * el esquema de docs/ARQUITECTURA_SAAS.md §4; la capa HTTP traduce camelCase
 * a columnas.
 */

export const ORG_PLANS = Object.freeze(['free', 'starter', 'pro', 'business', 'enterprise']);
export const VEHICLE_STATUSES = Object.freeze(['active', 'archived']);
export const UNIT_SYSTEMS = Object.freeze(['metric', 'imperial']);
export const MEMBER_ROLES = Object.freeze(['owner', 'admin', 'technician', 'reception']);
export const MAX_PASSWORD_LENGTH = 200;
export const MIN_PASSWORD_LENGTH = 8;

const name = (label, max = 120, min = 2) => ({ type: 'string', label, min, max, required: true });

export const ORG_CREATE = Object.freeze({
    name: name('El nombre del taller'),
    slug: { type: 'slug', label: 'El identificador', max: 60 },
    planCode: { type: 'enum', label: 'El plan', values: ORG_PLANS },
    timezone: { type: 'timezone', label: 'La zona horaria' },
    currency: { type: 'currency', label: 'La moneda' },
    units: { type: 'enum', label: 'El sistema de unidades', values: UNIT_SYSTEMS },
});

export const ORG_UPDATE = Object.freeze({
    name: name('El nombre del taller'),
    planCode: { type: 'enum', label: 'El plan', values: ORG_PLANS },
    timezone: { type: 'timezone', label: 'La zona horaria' },
    currency: { type: 'currency', label: 'La moneda' },
    units: { type: 'enum', label: 'El sistema de unidades', values: UNIT_SYSTEMS },
    status: { type: 'enum', label: 'El estado', values: ['active', 'suspended', 'cancelled'] },
});

export const LOCATION_CREATE = Object.freeze({
    name: name('El nombre de la ubicación', 120, 1),
    address: { type: 'string', label: 'La dirección', max: 2000, nullable: true },
    phone: { type: 'string', label: 'El teléfono', max: 40, nullable: true },
    timezone: { type: 'timezone', label: 'La zona horaria', nullable: true },
    active: { type: 'boolean', label: 'El estado activo' },
});

export const LOCATION_UPDATE = Object.freeze({
    name: name('El nombre de la ubicación', 120, 1),
    address: { type: 'string', label: 'La dirección', max: 2000, nullable: true },
    phone: { type: 'string', label: 'El teléfono', max: 40, nullable: true },
    timezone: { type: 'timezone', label: 'La zona horaria', nullable: true },
    active: { type: 'boolean', label: 'El estado activo' },
});

export const CUSTOMER_CREATE = Object.freeze({
    name: name('El nombre del cliente', 160, 2),
    phone: { type: 'string', label: 'El teléfono', max: 40, nullable: true },
    email: { type: 'email', label: 'El correo', nullable: true },
    userId: { type: 'uuid', label: 'El usuario vinculado', nullable: true },
    notes: { type: 'string', label: 'Las notas', max: 4000, nullable: true },
});

export const CUSTOMER_UPDATE = Object.freeze({
    name: name('El nombre del cliente', 160, 2),
    phone: { type: 'string', label: 'El teléfono', max: 40, nullable: true },
    email: { type: 'email', label: 'El correo', nullable: true },
    userId: { type: 'uuid', label: 'El usuario vinculado', nullable: true },
    notes: { type: 'string', label: 'Las notas', max: 4000, nullable: true },
});

export const VEHICLE_CREATE = Object.freeze({
    homeLocationId: { type: 'uuid', label: 'La ubicación', nullable: true },
    customerId: { type: 'uuid', label: 'El cliente', nullable: true },
    vin: { type: 'vin', label: 'El VIN', nullable: true },
    plate: { type: 'string', label: 'La matrícula', max: 20, upper: true, nullable: true },
    make: { type: 'string', label: 'La marca', max: 60, nullable: true },
    model: { type: 'string', label: 'El modelo', max: 80, nullable: true },
    year: { type: 'integer', label: 'El año', min: 1886, max: 2100, nullable: true },
    engine: { type: 'string', label: 'El motor', max: 80, nullable: true },
    color: { type: 'string', label: 'El color', max: 40, nullable: true },
    fuelTypeId: { type: 'uuid', label: 'El tipo de combustible', nullable: true },
    tankCapacityMl: { type: 'integer', label: 'La capacidad del tanque', min: 1, max: 1_000_000, nullable: true },
    odometerInitialM: { type: 'integer', label: 'El odómetro inicial', min: 0, max: 100_000_000, nullable: true },
    odometerCurrentM: { type: 'integer', label: 'El odómetro actual', min: 0, max: 100_000_000, nullable: true },
    currency: { type: 'currency', label: 'La moneda', nullable: true },
    units: { type: 'enum', label: 'El sistema de unidades', values: UNIT_SYSTEMS, nullable: true },
    status: { type: 'enum', label: 'El estado', values: VEHICLE_STATUSES },
    notes: { type: 'string', label: 'Las notas', max: 4000, nullable: true },
});

export const VEHICLE_UPDATE = VEHICLE_CREATE;

export const MEMBER_CREATE = Object.freeze({
    email: { type: 'email', label: 'El correo', required: true },
    name: { type: 'string', label: 'El nombre', max: 120, nullable: true },
    role: { type: 'enum', label: 'El rol', values: MEMBER_ROLES, required: true },
    homeLocationId: { type: 'uuid', label: 'La ubicación', nullable: true },
    password: { type: 'string', label: 'La contraseña', min: MIN_PASSWORD_LENGTH, max: MAX_PASSWORD_LENGTH },
});

export const MEMBER_UPDATE = Object.freeze({
    role: { type: 'enum', label: 'El rol', values: MEMBER_ROLES },
    homeLocationId: { type: 'uuid', label: 'La ubicación', nullable: true },
    status: { type: 'enum', label: 'El estado', values: ['active', 'suspended'] },
});

export const LOGIN = Object.freeze({
    email: { type: 'email', label: 'El correo', required: true },
    password: { type: 'string', label: 'La contraseña', min: 1, max: MAX_PASSWORD_LENGTH, required: true, trim: false },
});

export const REGISTER = Object.freeze({
    email: { type: 'email', label: 'El correo', required: true },
    password: { type: 'string', label: 'La contraseña', min: MIN_PASSWORD_LENGTH, max: MAX_PASSWORD_LENGTH, required: true, trim: false },
    name: { type: 'string', label: 'El nombre', max: 120, nullable: true },
    orgName: name('El nombre del taller', 120, 2),
    timezone: { type: 'timezone', label: 'La zona horaria' },
    currency: { type: 'currency', label: 'La moneda' },
});

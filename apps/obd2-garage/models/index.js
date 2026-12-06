/**
 * Modelos Sequelize para OpenFusionAPI
 *
 * OpenFusionAPI inyecta `sequelize` y `DataTypes` en el contexto.
 * Los modelos se definen aquí y se registran en `app.models`.
 */
import { v7 as uuidv7 } from 'uuid';

/**
 * Genera UUID v7 (timestamp + random) compatible con la spec actual.
 */
function generateUUID() {
    return uuidv7();
}

export function registerModels(app) {
    const { sequelize, DataTypes } = app;

    // ============================================================
    // ORGANIZACIÓN Y TENANCIA
    // ============================================================

    const Organization = sequelize.define('Organization', {
        id: {
            type: DataTypes.UUID,
            primaryKey: true,
            defaultValue: DataTypes.UUIDV4,
        },
        name: { type: DataTypes.STRING(120), allowNull: false },
        slug: { type: DataTypes.STRING(60), allowNull: false, unique: true },
        planCode: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'free' },
        timezone: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'UTC' },
        currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: 'USD' },
        units: { type: DataTypes.ENUM('metric', 'imperial'), allowNull: false, defaultValue: 'metric' },
        status: { type: DataTypes.ENUM('active', 'suspended', 'cancelled'), allowNull: false, defaultValue: 'active' },
        settingsJson: { type: DataTypes.JSONB, allowNull: true, defaultValue: {} },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'organization',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['slug'], unique: true },
            { fields: ['deleted_at'] },
        ],
    });

    const Location = sequelize.define('Location', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        name: { type: DataTypes.STRING(120), allowNull: false },
        address: { type: DataTypes.TEXT, allowNull: true },
        phone: { type: DataTypes.STRING(40), allowNull: true },
        timezone: { type: DataTypes.STRING(50), allowNull: true },
        active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'location',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [{ fields: ['org_id', 'deleted_at'] }],
    });

    // ============================================================
    // USUARIOS Y MEMBRESÍAS (OpenFusionAPI gestiona usuarios base)
    // ============================================================

    const AppUser = sequelize.define('AppUser', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        email: { type: DataTypes.STRING(255), allowNull: false, unique: true },
        name: { type: DataTypes.STRING(120), allowNull: true },
        avatarUrl: { type: DataTypes.STRING(500), allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'app_user',
        timestamps: false,
        underscored: true,
    });

    const Membership = sequelize.define('Membership', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        userId: { type: DataTypes.UUID, allowNull: false, references: { model: 'app_user', key: 'id' } },
        role: { type: DataTypes.ENUM('owner', 'admin', 'technician', 'reception', 'customer'), allowNull: false },
        homeLocationId: { type: DataTypes.UUID, allowNull: true, references: { model: 'location', key: 'id' } },
        status: { type: DataTypes.ENUM('active', 'suspended'), allowNull: false, defaultValue: 'active' },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'membership',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'user_id'], unique: true, where: { deleted_at: null } },
            { fields: ['user_id', 'deleted_at'] },
        ],
    });

    // ============================================================
    // CLIENTES Y VEHÍCULOS
    // ============================================================

    const Customer = sequelize.define('Customer', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        name: { type: DataTypes.STRING(160), allowNull: false },
        phone: { type: DataTypes.STRING(40), allowNull: true },
        email: { type: DataTypes.STRING(255), allowNull: true },
        userId: { type: DataTypes.UUID, allowNull: true, references: { model: 'app_user', key: 'id' } },
        notes: { type: DataTypes.TEXT, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'customer',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [{ fields: ['org_id', 'deleted_at'] }],
    });

    const Vehicle = sequelize.define('Vehicle', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        homeLocationId: { type: DataTypes.UUID, allowNull: true, references: { model: 'location', key: 'id' } },
        customerId: { type: DataTypes.UUID, allowNull: true, references: { model: 'customer', key: 'id' } },
        vin: { type: DataTypes.STRING(17), allowNull: true },
        plate: { type: DataTypes.STRING(20), allowNull: true },
        make: { type: DataTypes.STRING(60), allowNull: true },
        model: { type: DataTypes.STRING(80), allowNull: true },
        year: { type: DataTypes.INTEGER, allowNull: true },
        engine: { type: DataTypes.STRING(80), allowNull: true },
        color: { type: DataTypes.STRING(40), allowNull: true },
        fuelTypeId: { type: DataTypes.UUID, allowNull: true },
        tankCapacityMl: { type: DataTypes.INTEGER, allowNull: true },
        odometerInitialM: { type: DataTypes.INTEGER, allowNull: true },
        odometerCurrentM: { type: DataTypes.INTEGER, allowNull: true },
        currency: { type: DataTypes.STRING(3), allowNull: true },
        units: { type: DataTypes.ENUM('metric', 'imperial'), allowNull: true },
        status: { type: DataTypes.ENUM('active', 'archived'), allowNull: false, defaultValue: 'active' },
        notes: { type: DataTypes.TEXT, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'vehicle',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'updated_at'] },
            { fields: ['org_id', 'customer_id'] },
            { fields: ['org_id', 'home_location_id'] },
        ],
    });

    // ============================================================
    // CATÁLOGOS GLOBALES Y OVERRIDES
    // ============================================================

    const FuelType = sequelize.define('FuelType', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: true, references: { model: 'organization', key: 'id' } },
        code: { type: DataTypes.STRING(30), allowNull: false },
        name: { type: DataTypes.STRING(80), allowNull: false },
        category: { type: DataTypes.ENUM('liquid', 'gas', 'electric', 'hybrid'), allowNull: false, defaultValue: 'liquid' },
        sort: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        customName: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'fuel_type',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'code'], unique: true, where: { deleted_at: null } },
        ],
    });

    const MaintenanceType = sequelize.define('MaintenanceType', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: true, references: { model: 'organization', key: 'id' } },
        code: { type: DataTypes.STRING(40), allowNull: false },
        name: { type: DataTypes.STRING(80), allowNull: false },
        category: { type: DataTypes.ENUM('preventive', 'corrective', 'routine'), allowNull: false, defaultValue: 'preventive' },
        sort: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        customName: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'maintenance_type',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'code'], unique: true, where: { deleted_at: null } },
        ],
    });

    // ============================================================
    // LIBRO DEL TALLER: COMBUSTIBLE, GASTOS, MANTENIMIENTO
    // ============================================================

    const FuelEntry = sequelize.define('FuelEntry', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        filledAt: { type: DataTypes.DATE, allowNull: false },
        odometerM: { type: DataTypes.INTEGER, allowNull: false },
        volumeMl: { type: DataTypes.INTEGER, allowNull: false },
        totalCents: { type: DataTypes.BIGINT, allowNull: false },
        currency: { type: DataTypes.STRING(3), allowNull: true },
        fuelTypeId: { type: DataTypes.UUID, allowNull: true, references: { model: 'fuel_type', key: 'id' } },
        isFull: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        station: { type: DataTypes.STRING(120), allowNull: true },
        notes: { type: DataTypes.TEXT, allowNull: true },
        attachmentId: { type: DataTypes.UUID, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'fuel_entry',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'filled_at'] },
            { fields: ['org_id', 'deleted_at'] },
        ],
    });

    const Expense = sequelize.define('Expense', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        category: { type: DataTypes.STRING(40), allowNull: false },
        incurredAt: { type: DataTypes.DATE, allowNull: false },
        odometerM: { type: DataTypes.INTEGER, allowNull: true },
        amountCents: { type: DataTypes.BIGINT, allowNull: false },
        currency: { type: DataTypes.STRING(3), allowNull: true },
        vendor: { type: DataTypes.STRING(120), allowNull: true },
        notes: { type: DataTypes.TEXT, allowNull: true },
        attachmentId: { type: DataTypes.UUID, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'expense',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [{ fields: ['org_id', 'vehicle_id', 'incurred_at'] }],
    });

    const MaintenancePlan = sequelize.define('MaintenancePlan', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        maintenanceTypeId: { type: DataTypes.UUID, allowNull: true, references: { model: 'maintenance_type', key: 'id' } },
        intervalKm: { type: DataTypes.INTEGER, allowNull: true },
        intervalMonths: { type: DataTypes.INTEGER, allowNull: true },
        lastServiceM: { type: DataTypes.INTEGER, allowNull: true },
        lastServiceAt: { type: DataTypes.DATE, allowNull: true },
        nextDueM: { type: DataTypes.INTEGER, allowNull: true },
        nextDueAt: { type: DataTypes.DATE, allowNull: true },
        active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        notes: { type: DataTypes.TEXT, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'maintenance_plan',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'active'] },
        ],
    });

    const MaintenanceRecord = sequelize.define('MaintenanceRecord', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        planId: { type: DataTypes.UUID, allowNull: true, references: { model: 'maintenance_plan', key: 'id' } },
        maintenanceTypeId: { type: DataTypes.UUID, allowNull: true, references: { model: 'maintenance_type', key: 'id' } },
        performedAt: { type: DataTypes.DATE, allowNull: false },
        odometerM: { type: DataTypes.INTEGER, allowNull: true },
        laborCents: { type: DataTypes.BIGINT, allowNull: true },
        partsCents: { type: DataTypes.BIGINT, allowNull: true },
        totalCents: { type: DataTypes.BIGINT, allowNull: false },
        currency: { type: DataTypes.STRING(3), allowNull: true },
        vendor: { type: DataTypes.STRING(120), allowNull: true },
        notes: { type: DataTypes.TEXT, allowNull: true },
        attachmentId: { type: DataTypes.UUID, allowNull: true },
        partNumber: { type: DataTypes.STRING(60), allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'maintenance_record',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'performed_at'] },
        ],
    });

    // ============================================================
    // DIAGNÓSTICO: DTC, ANOMALÍAS, GRABACIONES
    // ============================================================

    const DtcEvent = sequelize.define('DtcEvent', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        readAt: { type: DataTypes.DATE, allowNull: false },
        source: { type: DataTypes.STRING(40), allowNull: true },
        codesJson: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
        milStatus: { type: DataTypes.BOOLEAN, allowNull: true },
        freezeFrameJson: { type: DataTypes.JSONB, allowNull: true },
        cleared: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        notes: { type: DataTypes.TEXT, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'dtc_event',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'read_at'] },
        ],
    });

    const Anomaly = sequelize.define('Anomaly', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        detectedAt: { type: DataTypes.DATE, allowNull: false },
        kind: { type: DataTypes.STRING(40), allowNull: false },
        severity: { type: DataTypes.ENUM('info', 'warning', 'critical'), allowNull: false },
        payloadJson: { type: DataTypes.JSONB, allowNull: true },
        bufferStartAt: { type: DataTypes.DATE, allowNull: true },
        bufferEndAt: { type: DataTypes.DATE, allowNull: true },
        status: { type: DataTypes.ENUM('open', 'acknowledged', 'closed'), allowNull: false, defaultValue: 'open' },
        notifiedAt: { type: DataTypes.DATE, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'anomaly',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'detected_at'] },
        ],
    });

    const Recording = sequelize.define('Recording', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        startedAt: { type: DataTypes.DATE, allowNull: false },
        endedAt: { type: DataTypes.DATE, allowNull: true },
        source: { type: DataTypes.ENUM('personal', 'shop'), allowNull: false },
        sampleCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        status: { type: DataTypes.ENUM('recording', 'completed', 'interrupted'), allowNull: false, defaultValue: 'recording' },
        expiresAt: { type: DataTypes.DATE, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'recording',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'started_at'] },
        ],
    });

    const RecordingChunk = sequelize.define('RecordingChunk', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        recordingId: { type: DataTypes.UUID, allowNull: false, references: { model: 'recording', key: 'id' } },
        seq: { type: DataTypes.INTEGER, allowNull: false },
        startedAt: { type: DataTypes.DATE, allowNull: true },
        endedAt: { type: DataTypes.DATE, allowNull: true },
        sampleCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        encoding: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'jsonl' },
        data: { type: DataTypes.TEXT('long'), allowNull: false },
        sizeBytes: { type: DataTypes.BIGINT, allowNull: false },
        sha256: { type: DataTypes.STRING(64), allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'recording_chunk',
        timestamps: false,
        underscored: true,
        indexes: [
            { fields: ['recording_id', 'seq'], unique: true },
        ],
    });

    // ============================================================
    // ADJUNTOS (BLOB en PostgreSQL = BYTEA)
    // ============================================================

    const Attachment = sequelize.define('Attachment', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        entity: { type: DataTypes.STRING(40), allowNull: false, defaultValue: 'vehicle' },
        entityId: { type: DataTypes.UUID, allowNull: true },
        kind: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'photo' },
        mime: { type: DataTypes.STRING(60), allowNull: false },
        sizeBytes: { type: DataTypes.BIGINT, allowNull: false },
        sha256: { type: DataTypes.STRING(64), allowNull: false },
        data: { type: DataTypes.BLOB('long'), allowNull: false },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        deletedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'attachment',
        timestamps: false,
        underscored: true,
        paranoid: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'created_at'] },
            { fields: ['entity', 'entity_id'] },
            { fields: ['org_id', 'sha256'] },
        ],
    });

    // ============================================================
    // RECORDATORIOS Y NOTIFICACIONES
    // ============================================================

    const Reminder = sequelize.define('Reminder', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        kind: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'maintenance' },
        dueAt: { type: DataTypes.DATE, allowNull: true },
        dueM: { type: DataTypes.INTEGER, allowNull: true },
        channel: { type: DataTypes.ENUM('in_app', 'email'), allowNull: false, defaultValue: 'in_app' },
        status: { type: DataTypes.ENUM('pending', 'sent', 'ack', 'cancelled'), allowNull: false, defaultValue: 'pending' },
        sentAt: { type: DataTypes.DATE, allowNull: true },
        acknowledgedAt: { type: DataTypes.DATE, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'reminder',
        timestamps: false,
        underscored: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id', 'due_at'] },
            { fields: ['org_id', 'status', 'due_at'] },
        ],
    });

    const Notification = sequelize.define('Notification', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: true, references: { model: 'organization', key: 'id' } },
        toEmail: { type: DataTypes.STRING(255), allowNull: false },
        template: { type: DataTypes.STRING(60), allowNull: false },
        payloadJson: { type: DataTypes.JSONB, allowNull: false },
        status: { type: DataTypes.ENUM('queued', 'sending', 'sent', 'failed'), allowNull: false, defaultValue: 'queued' },
        attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        nextAttemptAt: { type: DataTypes.DATE, allowNull: true },
        sentAt: { type: DataTypes.DATE, allowNull: true },
        error: { type: DataTypes.TEXT, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'notification',
        timestamps: false,
        underscored: true,
        indexes: [
            { fields: ['status', 'next_attempt_at'] },
            { fields: ['org_id', 'status'] },
        ],
    });

    // ============================================================
    // PLANES, SUSCRIPCIONES, USO
    // ============================================================

    const Plan = sequelize.define('Plan', {
        code: { type: DataTypes.STRING(30), primaryKey: true },
        name: { type: DataTypes.STRING(80), allowNull: false },
        limitsJson: { type: DataTypes.JSONB, allowNull: false },
        priceCents: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
        currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: 'USD' },
        active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'plan',
        timestamps: false,
        underscored: true,
    });

    const Subscription = sequelize.define('Subscription', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        planCode: { type: DataTypes.STRING(30), allowNull: false, references: { model: 'plan', key: 'code' } },
        status: { type: DataTypes.ENUM('trial', 'active', 'past_due', 'cancelled'), allowNull: false, defaultValue: 'trial' },
        provider: { type: DataTypes.STRING(30), allowNull: true },
        providerRef: { type: DataTypes.STRING(120), allowNull: true },
        trialEndsAt: { type: DataTypes.DATE, allowNull: true },
        currentPeriodStart: { type: DataTypes.DATE, allowNull: true },
        currentPeriodEnd: { type: DataTypes.DATE, allowNull: true },
        cancelAtPeriodEnd: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'subscription',
        timestamps: false,
        underscored: true,
        indexes: [{ fields: ['org_id', 'status'] }],
    });

    const UsageCounter = sequelize.define('UsageCounter', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        periodStart: { type: DataTypes.DATEONLY, allowNull: false },
        periodEnd: { type: DataTypes.DATEONLY, allowNull: false },
        vehicles: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        users: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        locations: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        storageBytes: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
        emailsSent: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'usage_counter',
        timestamps: false,
        underscored: true,
        indexes: [{ fields: ['org_id', 'period_start'], unique: true }],
    });

    // ============================================================
    // SINCRONIZACIÓN Y AUDITORÍA
    // ============================================================

    const ChangeLog = sequelize.define('ChangeLog', {
        seq: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        entity: { type: DataTypes.STRING(60), allowNull: false },
        entityId: { type: DataTypes.UUID, allowNull: true },
        op: { type: DataTypes.ENUM('upsert', 'delete'), allowNull: false },
        rev: { type: DataTypes.INTEGER, allowNull: false },
        actorUserId: { type: DataTypes.UUID, allowNull: true },
        changedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'change_log',
        timestamps: false,
        underscored: true,
        indexes: [
            { fields: ['org_id', 'seq'] },
            { fields: ['org_id', 'entity', 'entity_id'] },
        ],
    });

    const SyncOperation = sequelize.define('SyncOperation', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        deviceId: { type: DataTypes.UUID, allowNull: true },
        opId: { type: DataTypes.UUID, allowNull: false },
        entity: { type: DataTypes.STRING(60), allowNull: false },
        entityId: { type: DataTypes.UUID, allowNull: false },
        result: { type: DataTypes.ENUM('accepted', 'conflict', 'rejected'), allowNull: false },
        processedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'sync_operation',
        timestamps: false,
        underscored: true,
        indexes: [
            { fields: ['org_id', 'op_id'], unique: true },
        ],
    });

    const AuditEvent = sequelize.define('AuditEvent', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        actorUserId: { type: DataTypes.UUID, allowNull: true },
        actorRole: { type: DataTypes.STRING(30), allowNull: true },
        action: { type: DataTypes.STRING(80), allowNull: false },
        entity: { type: DataTypes.STRING(60), allowNull: false },
        entityId: { type: DataTypes.UUID, allowNull: true },
        beforeJson: { type: DataTypes.JSONB, allowNull: true },
        afterJson: { type: DataTypes.JSONB, allowNull: true },
        ip: { type: DataTypes.STRING(45), allowNull: true },
        userAgent: { type: DataTypes.TEXT, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    }, {
        tableName: 'audit_event',
        timestamps: false,
        underscored: true,
        indexes: [
            { fields: ['org_id', 'created_at'] },
            { fields: ['entity', 'entity_id'] },
        ],
    });

    // ============================================================
    // VEHICLE LINK (emparejamiento PWA personal)
    // ============================================================

    const VehicleLink = sequelize.define('VehicleLink', {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        orgId: { type: DataTypes.UUID, allowNull: false, references: { model: 'organization', key: 'id' } },
        vehicleId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vehicle', key: 'id' } },
        codeHash: { type: DataTypes.STRING(64), allowNull: false },
        permissionsJson: { type: DataTypes.JSONB, allowNull: false },
        status: { type: DataTypes.ENUM('pending', 'active', 'revoked'), allowNull: false, defaultValue: 'pending' },
        attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        updatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        expiresAt: { type: DataTypes.DATE, allowNull: true },
        acceptedAt: { type: DataTypes.DATE, allowNull: true },
        revokedAt: { type: DataTypes.DATE, allowNull: true },
    }, {
        tableName: 'vehicle_link',
        timestamps: false,
        underscored: true,
        indexes: [
            { fields: ['org_id', 'vehicle_id'] },
            { fields: ['code_hash'], unique: true },
        ],
    });

    // ============================================================
    // ASOCIACIONES
    // ============================================================

    Organization.hasMany(Location, { foreignKey: 'orgId', as: 'locations' });
    Location.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });

    Organization.hasMany(Membership, { foreignKey: 'orgId', as: 'memberships' });
    Membership.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    AppUser.hasMany(Membership, { foreignKey: 'userId', as: 'memberships' });
    Membership.belongsTo(AppUser, { foreignKey: 'userId', as: 'user' });
    Location.hasMany(Membership, { foreignKey: 'homeLocationId', as: 'memberships' });
    Membership.belongsTo(Location, { foreignKey: 'homeLocationId', as: 'homeLocation' });

    Organization.hasMany(Customer, { foreignKey: 'orgId', as: 'customers' });
    Customer.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    AppUser.hasOne(Customer, { foreignKey: 'userId', as: 'customerProfile' });
    Customer.belongsTo(AppUser, { foreignKey: 'userId', as: 'user' });

    Organization.hasMany(Vehicle, { foreignKey: 'orgId', as: 'vehicles' });
    Vehicle.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Customer.hasMany(Vehicle, { foreignKey: 'customerId', as: 'vehicles' });
    Vehicle.belongsTo(Customer, { foreignKey: 'customerId', as: 'customer' });
    Location.hasMany(Vehicle, { foreignKey: 'homeLocationId', as: 'vehicles' });
    Vehicle.belongsTo(Location, { foreignKey: 'homeLocationId', as: 'homeLocation' });
    FuelType.hasMany(Vehicle, { foreignKey: 'fuelTypeId', as: 'vehicles' });
    Vehicle.belongsTo(FuelType, { foreignKey: 'fuelTypeId', as: 'fuelType' });

    Organization.hasMany(FuelType, { foreignKey: 'orgId', as: 'fuelTypes' });
    FuelType.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Organization.hasMany(MaintenanceType, { foreignKey: 'orgId', as: 'maintenanceTypes' });
    MaintenanceType.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });

    Organization.hasMany(FuelEntry, { foreignKey: 'orgId', as: 'fuelEntries' });
    FuelEntry.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(FuelEntry, { foreignKey: 'vehicleId', as: 'fuelEntries' });
    FuelEntry.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });
    FuelType.hasMany(FuelEntry, { foreignKey: 'fuelTypeId', as: 'fuelEntries' });
    FuelEntry.belongsTo(FuelType, { foreignKey: 'fuelTypeId', as: 'fuelType' });

    Organization.hasMany(Expense, { foreignKey: 'orgId', as: 'expenses' });
    Expense.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(Expense, { foreignKey: 'vehicleId', as: 'expenses' });
    Expense.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });

    Organization.hasMany(MaintenancePlan, { foreignKey: 'orgId', as: 'maintenancePlans' });
    MaintenancePlan.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(MaintenancePlan, { foreignKey: 'vehicleId', as: 'maintenancePlans' });
    MaintenancePlan.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });
    MaintenanceType.hasMany(MaintenancePlan, { foreignKey: 'maintenanceTypeId', as: 'plans' });
    MaintenancePlan.belongsTo(MaintenanceType, { foreignKey: 'maintenanceTypeId', as: 'maintenanceType' });

    Organization.hasMany(MaintenanceRecord, { foreignKey: 'orgId', as: 'maintenanceRecords' });
    MaintenanceRecord.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(MaintenanceRecord, { foreignKey: 'vehicleId', as: 'maintenanceRecords' });
    MaintenanceRecord.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });
    MaintenancePlan.hasMany(MaintenanceRecord, { foreignKey: 'planId', as: 'records' });
    MaintenanceRecord.belongsTo(MaintenancePlan, { foreignKey: 'planId', as: 'plan' });
    MaintenanceType.hasMany(MaintenanceRecord, { foreignKey: 'maintenanceTypeId', as: 'records' });
    MaintenanceRecord.belongsTo(MaintenanceType, { foreignKey: 'maintenanceTypeId', as: 'maintenanceType' });

    Organization.hasMany(DtcEvent, { foreignKey: 'orgId', as: 'dtcEvents' });
    DtcEvent.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(DtcEvent, { foreignKey: 'vehicleId', as: 'dtcEvents' });
    DtcEvent.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });

    Organization.hasMany(Anomaly, { foreignKey: 'orgId', as: 'anomalies' });
    Anomaly.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(Anomaly, { foreignKey: 'vehicleId', as: 'anomalies' });
    Anomaly.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });

    Organization.hasMany(Recording, { foreignKey: 'orgId', as: 'recordings' });
    Recording.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(Recording, { foreignKey: 'vehicleId', as: 'recordings' });
    Recording.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });

    Recording.hasMany(RecordingChunk, { foreignKey: 'recordingId', as: 'chunks' });
    RecordingChunk.belongsTo(Recording, { foreignKey: 'recordingId', as: 'recording' });

    Organization.hasMany(Attachment, { foreignKey: 'orgId', as: 'attachments' });
    Attachment.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(Attachment, { foreignKey: 'vehicleId', as: 'attachments' });
    Attachment.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });

    Organization.hasMany(Reminder, { foreignKey: 'orgId', as: 'reminders' });
    Reminder.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(Reminder, { foreignKey: 'vehicleId', as: 'reminders' });
    Reminder.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });

    Organization.hasMany(Notification, { foreignKey: 'orgId', as: 'notifications' });
    Notification.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });

    Organization.hasOne(Subscription, { foreignKey: 'orgId', as: 'subscription' });
    Subscription.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Plan.hasMany(Subscription, { foreignKey: 'planCode', sourceKey: 'code', as: 'subscriptions' });
    Subscription.belongsTo(Plan, { foreignKey: 'planCode', targetKey: 'code', as: 'plan' });

    Organization.hasMany(UsageCounter, { foreignKey: 'orgId', as: 'usageCounters' });
    UsageCounter.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });

    Organization.hasMany(ChangeLog, { foreignKey: 'orgId', as: 'changeLog' });
    ChangeLog.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });

    Organization.hasMany(SyncOperation, { foreignKey: 'orgId', as: 'syncOperations' });
    SyncOperation.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });

    Organization.hasMany(AuditEvent, { foreignKey: 'orgId', as: 'auditEvents' });
    AuditEvent.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });

    Organization.hasMany(VehicleLink, { foreignKey: 'orgId', as: 'vehicleLinks' });
    VehicleLink.belongsTo(Organization, { foreignKey: 'orgId', as: 'organization' });
    Vehicle.hasMany(VehicleLink, { foreignKey: 'vehicleId', as: 'links' });
    VehicleLink.belongsTo(Vehicle, { foreignKey: 'vehicleId', as: 'vehicle' });

    // ============================================================
    // REGISTRAR EN APP
    // ============================================================

    app.models = {
        Organization,
        Location,
        AppUser,
        Membership,
        Customer,
        Vehicle,
        FuelType,
        MaintenanceType,
        FuelEntry,
        Expense,
        MaintenancePlan,
        MaintenanceRecord,
        DtcEvent,
        Anomaly,
        Recording,
        RecordingChunk,
        Attachment,
        Reminder,
        Notification,
        Plan,
        Subscription,
        UsageCounter,
        ChangeLog,
        SyncOperation,
        AuditEvent,
        VehicleLink,
    };

    console.log('[obd2-garage] Modelos registrados:', Object.keys(app.models).length);
}
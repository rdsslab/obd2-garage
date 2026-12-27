/**
 * Diagnóstico, anomalías y grabaciones (docs §4.6).
 *
 * Todo filtrado por `org_id` y `deleted_at IS NULL`. Los bloques de grabación
 * se guardan como texto JSONL (encoding `jsonl`): el cuerpo HTTP ya es JSON y
 * así el contenido queda auditable; `size_bytes` y `sha256` se calculan en el
 * servidor y no se confía en los del cliente.
 */
import crypto from 'node:crypto';
import { byteLength } from '../bytes.js';
import { nowIso } from './db.js';
import { mapRow, buildAssignments } from '../data-utils.js';

const inClause = (values) => (values.length ? `IN (${values.map(() => '?').join(', ')})` : 'IN (NULL)');

const DTC_BOOLEANS = ['cleared'];

function filtersFor(table, orgId, filters, { order, extra = [] }) {
    const clauses = [`t.org_id = ?`, 't.deleted_at IS NULL'];
    const values = [String(orgId)];
    if (filters.vehicleId) { clauses.push('t.vehicle_id = ?'); values.push(String(filters.vehicleId)); }
    if (filters.vehicleIds) {
        clauses.push(`t.vehicle_id ${inClause(filters.vehicleIds)}`);
        values.push(...filters.vehicleIds.map(String));
    }
    if (filters.locationId) { clauses.push('v.home_location_id = ?'); values.push(String(filters.locationId)); }
    for (const [column, value] of extra) {
        if (value != null) { clauses.push(`t.${column} = ?`); values.push(String(value)); }
    }
    if (filters.from) { clauses.push(`t.${order} >= ?`); values.push(String(filters.from)); }
    if (filters.to) { clauses.push(`t.${order} <= ?`); values.push(String(filters.to)); }
    return { where: clauses.join(' AND '), values };
}

export function withDiagnostics(store, db) {
    // ------------------------------------------------------------------ DTC

    store.listDtcEvents = async (orgId, filters = {}) => {
        const { where, values } = filtersFor('dtc_event', orgId, filters, { order: 'read_at' });
        return (await db.prepare(`SELECT t.*, v.plate AS vehicle_plate, v.make AS vehicle_make, v.model AS vehicle_model
            FROM dtc_event t
            JOIN vehicle v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
            WHERE ${where}
            ORDER BY t.read_at DESC, t.id
            LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(filters.limit) || 50, 200), Math.max(0, Number(filters.offset) || 0))
            ).map(row => {
                const event = mapRow(row, { booleans: DTC_BOOLEANS });
                event.codes = row.codes_json ? JSON.parse(row.codes_json) : [];
                event.freezeFrame = row.freeze_frame_json ? JSON.parse(row.freeze_frame_json) : null;
                delete event.codesJson;
                delete event.freezeFrameJson;
                return event;
            });
    };

    store.createDtcEvent = async ({
        id, orgId, vehicleId, readAt, source = 'shop', codes = [],
        milStatus = null, freezeFrame = null, cleared = false, notes = null,
        createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO dtc_event
            (id, org_id, vehicle_id, read_at, source, codes_json, mil_status,
             freeze_frame_json, cleared, notes, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(String(id), String(orgId), String(vehicleId), String(readAt), String(source),
                JSON.stringify(codes), milStatus, freezeFrame == null ? null : JSON.stringify(freezeFrame),
                cleared ? 1 : 0, notes, createdBy, at, at);
        return (await store.listDtcEvents(orgId, { vehicleId, limit: 1 }))[0] ?? null;
    };

    store.getDtcEvent = async (orgId, id) => {
        const row = await db.prepare('SELECT * FROM dtc_event WHERE id = ? AND org_id = ? AND deleted_at IS NULL')
            .get(String(id), String(orgId));
        if (!row) return null;
        const event = mapRow(row, { booleans: DTC_BOOLEANS });
        event.codes = row.codes_json ? JSON.parse(row.codes_json) : [];
        event.freezeFrame = row.freeze_frame_json ? JSON.parse(row.freeze_frame_json) : null;
        delete event.codesJson;
        delete event.freezeFrameJson;
        return event;
    };

    // --------------------------------------------------------------- anomalías

    store.listAnomalies = async (orgId, filters = {}) => {
        const { where, values } = filtersFor('anomaly', orgId, filters, {
            order: 'detected_at',
            extra: [['status', filters.status], ['severity', filters.severity]],
        });
        return (await db.prepare(`SELECT t.*, v.plate AS vehicle_plate, v.make AS vehicle_make, v.model AS vehicle_model
            FROM anomaly t
            JOIN vehicle v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
            WHERE ${where}
            ORDER BY t.detected_at DESC, t.id
            LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(filters.limit) || 50, 200), Math.max(0, Number(filters.offset) || 0))
            ).map(row => {
                const anomaly = mapRow(row);
                anomaly.payload = row.payload_json ? JSON.parse(row.payload_json) : null;
                delete anomaly.payloadJson;
                return anomaly;
            });
    };

    store.getAnomaly = async (orgId, id) => {
        const row = await db.prepare('SELECT * FROM anomaly WHERE id = ? AND org_id = ? AND deleted_at IS NULL')
            .get(String(id), String(orgId));
        if (!row) return null;
        const anomaly = mapRow(row);
        anomaly.payload = row.payload_json ? JSON.parse(row.payload_json) : null;
        delete anomaly.payloadJson;
        return anomaly;
    };

    store.createAnomaly = async ({
        id, orgId, vehicleId, detectedAt, kind, severity, payload = null,
        bufferStartAt = null, bufferEndAt = null, status = 'open', createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO anomaly
            (id, org_id, vehicle_id, detected_at, kind, severity, payload_json,
             buffer_start_at, buffer_end_at, status, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(String(id), String(orgId), String(vehicleId), String(detectedAt), String(kind),
                String(severity), payload == null ? null : JSON.stringify(payload),
                bufferStartAt, bufferEndAt, String(status), createdBy, at, at);
        return await store.getAnomaly(orgId, id);
    };

    store.updateAnomaly = async (orgId, id, fields) => {
        const allowed = ['status', 'notifiedAt', 'payload'];
        const values = [];
        const assignments = [];
        for (const key of allowed) {
            if (!(key in fields)) continue;
            if (key === 'payload') {
                values.push(fields.payload == null ? null : JSON.stringify(fields.payload));
                assignments.push('payload_json = ?');
            } else {
                values.push(fields[key]);
                assignments.push(`${key === 'notifiedAt' ? 'notified_at' : key} = ?`);
            }
        }
        if (!assignments.length) return await store.getAnomaly(orgId, id);
        values.push(nowIso(), String(id), String(orgId));
        await db.prepare(`UPDATE anomaly SET ${assignments.join(', ')}, updated_at = ?
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`).run(...values);
        return await store.getAnomaly(orgId, id);
    };

    // ------------------------------------------------------------ grabaciones

    store.listRecordings = async (orgId, filters = {}) => {
        const { where, values } = filtersFor('recording', orgId, filters, {
            order: 'started_at',
            extra: [['source', filters.source]],
        });
        return (await db.prepare(`SELECT t.*, v.plate AS vehicle_plate, v.make AS vehicle_make, v.model AS vehicle_model
            FROM recording t
            JOIN vehicle v ON v.id = t.vehicle_id AND v.deleted_at IS NULL
            WHERE ${where}
            ORDER BY t.started_at DESC, t.id
            LIMIT ? OFFSET ?`)
            .all(...values, Math.min(Number(filters.limit) || 50, 200), Math.max(0, Number(filters.offset) || 0))
            ).map(row => mapRow(row));
    };

    store.getRecording = async (orgId, id) => mapRow(await db.prepare(
        'SELECT * FROM recording WHERE id = ? AND org_id = ? AND deleted_at IS NULL',
    ).get(String(id), String(orgId)));

    store.createRecording = async ({
        id, orgId, vehicleId, startedAt, endedAt = null, source = 'shop',
        sampleRateMs = null, retentionPolicy = null, expiresAt = null, createdBy = null,
    }) => {
        const at = nowIso();
        await db.prepare(`INSERT INTO recording
            (id, org_id, vehicle_id, started_at, ended_at, source, sample_rate_ms,
             retention_policy, expires_at, chunk_count, total_samples, created_by,
             created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`)
            .run(String(id), String(orgId), String(vehicleId), String(startedAt), endedAt,
                String(source), sampleRateMs, retentionPolicy, expiresAt, createdBy, at, at);
        return await store.getRecording(orgId, id);
    };

    store.updateRecording = async (orgId, id, fields) => {
        const values = [];
        const assignments = buildAssignments(fields, values);
        if (!assignments.length) return await store.getRecording(orgId, id);
        values.push(nowIso(), String(id), String(orgId));
        await db.prepare(`UPDATE recording SET ${assignments.join(', ')}, updated_at = ?
            WHERE id = ? AND org_id = ? AND deleted_at IS NULL`).run(...values);
        return await store.getRecording(orgId, id);
    };

    /**
     * Añade un bloque (idempotente por `seq`). Recalcula `chunk_count` y
     * `total_samples` de la grabación dentro de la misma transacción del
     * llamador. Devuelve `{ chunk, inserted }`.
     */
    store.addRecordingChunk = async ({
        id, orgId, recordingId, seq, startedAt = null, endedAt = null,
        sampleCount = 0, encoding = 'jsonl', data, sha256 = null,
    }) => {
        const recording = await store.getRecording(orgId, recordingId);
        if (!recording) return null;
        const text = String(data ?? '');
        const size = byteLength(text);
        const digest = sha256 ?? crypto.createHash('sha256').update(text).digest('hex');
        const existing = await db.prepare(
            'SELECT * FROM recording_chunk WHERE recording_id = ? AND seq = ?',
        ).get(String(recordingId), Number(seq));
        if (existing) return { chunk: mapRow(existing), inserted: false };

        await db.prepare(`INSERT INTO recording_chunk
            (id, recording_id, seq, started_at, ended_at, sample_count, encoding,
             data, size_bytes, sha256, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(String(id), String(recordingId), Number(seq), startedAt, endedAt,
                Number(sampleCount) || 0, String(encoding), text, size, digest, nowIso());

        const totals = await db.prepare(`SELECT COUNT(*) AS chunks, COALESCE(SUM(sample_count), 0) AS samples
            FROM recording_chunk WHERE recording_id = ?`).get(String(recordingId));
        await store.updateRecording(orgId, recordingId, {
            chunkCount: Number(totals.chunks),
            totalSamples: Number(totals.samples),
        });
        return {
            chunk: mapRow(await db.prepare(
                'SELECT * FROM recording_chunk WHERE recording_id = ? AND seq = ?',
            ).get(String(recordingId), Number(seq))),
            inserted: true,
        };
    };

    store.getRecordingChunk = async (orgId, recordingId, seq) => {
        const recording = await store.getRecording(orgId, recordingId);
        if (!recording) return null;
        return mapRow(await db.prepare(
            'SELECT * FROM recording_chunk WHERE recording_id = ? AND seq = ?',
        ).get(String(recordingId), Number(seq)));
    };

    /** Purga explícita de una grabación (admin): borra bloques y cabecera. */
    store.deleteRecording = async (orgId, id) => {
        const recording = await store.getRecording(orgId, id);
        if (!recording) return null;
        await db.prepare('DELETE FROM recording_chunk WHERE recording_id = ?').run(String(id));
        await db.prepare('DELETE FROM recording WHERE id = ? AND org_id = ?').run(String(id), String(orgId));
        return recording;
    };

    /** Cierra una grabación si sigue abierta (idempotente). */
    store.closeRecording = async (orgId, id, endedAt = nowIso()) => {
        const recording = await store.getRecording(orgId, id);
        if (!recording || recording.endedAt) return recording;
        return await store.updateRecording(orgId, id, { endedAt });
    };
}

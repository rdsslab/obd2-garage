/**
 * Cola de subida de la PWA personal al taller emparejado (docs §7).
 *
 * Local-first: cada lectura de DTC, anomalía o grabación se guarda siempre en
 * el dispositivo. Si hay un vínculo activo y el consentimiento lo permite, se
 * encola aquí y se reintenta con conexión. La cola vive en localStorage
 * (`Outbox`, con `opId` idempotente) y las grabaciones se envían por bloques
 * idempotentes por `seq`.
 *
 * El servidor decide el vehículo a partir del token de vínculo; esta cola solo
 * envía datos del vehículo emparejado y los conserva si el vínculo cambia.
 */
import { Outbox } from './outbox.js';
import { loadShopLink, shopApi, RESOURCE, SHOP_LINK_KEY, SHOP_LINK_EVENT } from './shop-link.js';
import { t } from './i18n.js';

export const SHOP_OUTBOX_KEY = 'obd.shopoutbox.v1';
const RECORDING_MAP_KEY = 'obd.shoprec.v1';
const CHUNK_BYTES = 700_000;
const CHUNK_RECORDS = 2000;
const RETRY_MS = 1500;

const nowIso = (value) => {
    const time = Number(value);
    return new Date(Number.isFinite(time) && time > 0 ? time : Date.now()).toISOString();
};
const isoFrom = (value) => {
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : new Date().toISOString();
};

const readJson = (key, fallback) => {
    try {
        const raw = globalThis.localStorage?.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
};
const writeJson = (key, value) => {
    try {
        if (value == null) globalThis.localStorage?.removeItem(key);
        else globalThis.localStorage?.setItem(key, JSON.stringify(value));
    } catch { /* almacenamiento lleno o privado */ }
};

const permit = (link, kinds) => kinds.some(kind => link?.link?.permissions?.[kind]);
const severityFor = (severity) => (severity === 'critical' ? 'critical'
    : severity === 'info' ? 'info' : 'warning');

/** Códigos locales → forma del servidor (`{code,status}`). */
const codesFor = (log) => (log.dtcs ?? [])
    .slice(0, 200)
    .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (!entry?.code) return null;
        return { code: entry.code, status: entry.present ? 'present' : 'stored' };
    })
    .filter(Boolean);

export function startShopSync({
    toast = () => {}, getRecording = async () => null,
} = {}) {
    const outbox = new Outbox(globalThis.localStorage, { key: SHOP_OUTBOX_KEY });
    let flushing = false;
    let timer = null;
    let lastError = null;

    const bar = typeof document !== 'undefined' ? document.getElementById('shopSyncBar') : null;
    const statusEl = typeof document !== 'undefined' ? document.getElementById('shopSyncStatus') : null;
    const button = typeof document !== 'undefined' ? document.getElementById('shopSyncNow') : null;

    const pending = () => outbox.list();
    const linked = () => {
        const link = loadShopLink();
        return link?.token && link?.vehicle?.id ? link : null;
    };

    const canUpload = (link, op) => {
        if (op.entity === 'recording') return permit(link, ['recordings']);
        if (op.entity === 'anomaly') return permit(link, ['dtc', 'recordings']);
        return permit(link, ['dtc']);
    };

    function renderStatus() {
        if (!bar || !statusEl) return;
        const link = linked();
        bar.hidden = !link;
        if (!link) return;
        const ops = pending().filter(op => (op.payload?.vehicleId ?? op.profileId) === link.vehicle.id);
        const ready = ops.filter(op => canUpload(link, op)).length;
        const waiting = ops.length - ready;
        const parts = [];
        if (ready) parts.push(t('shop.syncPending', { n: ready }));
        else parts.push(t('shop.syncOk'));
        if (waiting) parts.push(t('shop.syncPerm', { n: waiting }));
        if (lastError) parts.push(t('shop.syncError', { msg: lastError }));
        statusEl.textContent = parts.join(' · ');
        if (button) {
            button.disabled = !ready || flushing;
            button.hidden = !ready;
        }
    }

    const schedule = () => {
        if (timer) return;
        timer = setTimeout(() => { timer = null; flush().catch(() => {}); }, RETRY_MS);
    };

    function enqueue({ opId, entity, vehicleId, data }) {
        if (!vehicleId) return null;
        const op = outbox.enqueue({
            opId,
            entity,
            action: 'upsert',
            profileId: vehicleId,
            payload: { vehicleId, data },
        });
        renderStatus();
        schedule();
        return op;
    }

    /** Cada lectura de DTC se guardó en local; se encola si el taller la admite. */
    function dtcSaved(log) {
        if (!log?.id || !log?.profileId) return null;
        return enqueue({
            opId: `dtc-${log.id}`,
            entity: 'dtc_event',
            vehicleId: log.profileId,
            data: {
                readAt: nowIso(log.createdAt),
                codes: codesFor(log),
                milStatus: (log.dtcs ?? []).some(d => d?.milOn) ? 'on' : 'off',
                cleared: log.cleared === true,
                notes: (log.errors ?? []).join(' · ').slice(0, 500) || null,
            },
        });
    }

    function anomalySaved(anomaly) {
        if (!anomaly?.id || !anomaly?.profileId) return null;
        return enqueue({
            opId: `anom-${anomaly.id}`,
            entity: 'anomaly',
            vehicleId: anomaly.profileId,
            data: {
                detectedAt: nowIso(anomaly.createdAt),
                kind: String(anomaly.rule || 'other').slice(0, 60),
                severity: severityFor(anomaly.severity),
                payload: {
                    message: anomaly.message ?? null,
                    value: anomaly.value ?? null,
                },
            },
        });
    }

    /** `finished` es el resumen de `LocalTrips.stop` (id, startedAt, rate...). */
    function recordingSaved(finished) {
        if (!finished?.id || !finished?.profileId) return null;
        return enqueue({
            opId: `rec-${finished.id}`,
            entity: 'recording',
            vehicleId: finished.profileId,
            data: {
                tripId: finished.id,
                startedAt: nowIso(finished.startedAt),
                endedAt: nowIso(finished.endedAt),
                sampleRateMs: finished.rate === '1s' ? 1000 : null,
            },
        });
    }

    async function sendRecording(link, data) {
        const map = readJson(RECORDING_MAP_KEY, {});
        let entry = map[data.tripId];
        if (!entry?.recordingId) {
            const created = await shopApi(link.server, link.token, RESOURCE.recordingCreate, {
                method: 'POST',
                body: {
                    startedAt: isoFrom(data.startedAt),
                    endedAt: isoFrom(data.endedAt),
                    sampleRateMs: data.sampleRateMs,
                    retentionPolicy: 'personal',
                },
            });
            entry = { recordingId: created.recording.id, nextIndex: 0, nextSeq: 0 };
            map[data.tripId] = entry;
            writeJson(RECORDING_MAP_KEY, map);
        }

        const records = await getRecording(data.tripId);
        if (!Array.isArray(records) || !records.length) return { chunks: 0 };
        const save = () => writeJson(RECORDING_MAP_KEY, map);
        let sent = 0;
        while (entry.nextIndex < records.length) {
            const batch = [];
            let bytes = 0;
            for (let i = entry.nextIndex; i < records.length && batch.length < CHUNK_RECORDS; i += 1) {
                const line = JSON.stringify(records[i]);
                const size = BufferByteLength(line) + 1;
                if (batch.length && bytes + size > CHUNK_BYTES) break;
                batch.push(line);
                bytes += size;
            }
            if (!batch.length) break;
            const first = records[entry.nextIndex];
            const last = records[entry.nextIndex + batch.length - 1];
            const res = await shopApi(link.server, link.token, RESOURCE.recordingChunk, {
                method: 'POST',
                body: {
                    id: entry.recordingId,
                    seq: entry.nextSeq,
                    data: batch.join('\n'),
                    sampleCount: batch.length,
                    startedAt: first?.t ? new Date(Number(first.t)).toISOString() : null,
                    endedAt: last?.t ? new Date(Number(last.t)).toISOString() : null,
                },
            });
            entry.nextIndex += batch.length;
            entry.nextSeq += 1;
            save();
            sent += 1;
        }
        return { chunks: sent };
    }

    async function flush() {
        if (flushing) return { sent: 0 };
        const link = linked();
        if (!link) { renderStatus(); return { sent: 0 }; }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return { sent: 0 };
        flushing = true;
        renderStatus();
        let sent = 0;
        try {
            const ops = pending().filter(op => (op.payload?.vehicleId ?? op.profileId) === link.vehicle.id);
            for (const op of ops) {
                if (!canUpload(link, op)) continue;
                try {
                    if (op.entity === 'recording') await sendRecording(link, op.payload.data);
                    else if (op.entity === 'anomaly') {
                        await shopApi(link.server, link.token, RESOURCE.anomaly, {
                            method: 'POST', body: op.payload.data,
                        });
                    } else {
                        await shopApi(link.server, link.token, RESOURCE.dtc, {
                            method: 'POST', body: op.payload.data,
                        });
                    }
                    outbox.ack(op.opId);
                    sent += 1;
                    lastError = null;
                } catch (err) {
                    outbox.fail(op.opId, err.message);
                    lastError = err.message;
                    // Sin red o error del servidor: se reintenta luego, en orden.
                    if (!err.status || err.status >= 500) break;
                    // 4xx (permiso, forma): se conserva el dato, se sigue con el resto.
                }
            }
        } finally {
            flushing = false;
            renderStatus();
            if (pending().some(op => canUpload(link, op))) schedule();
        }
        return { sent };
    }

    function clearVehicle(vehicleId) {
        const keep = pending().filter(op => (op.payload?.vehicleId ?? op.profileId) !== vehicleId);
        outbox.write(keep);
        renderStatus();
    }

    button?.addEventListener('click', () => {
        lastError = null;
        flush().then(({ sent }) => {
            if (sent) toast(t('shop.syncDone', { n: sent }));
        }).catch(err => toast(err.message));
    });
    if (typeof window !== 'undefined') {
        window.addEventListener(SHOP_LINK_EVENT, () => { lastError = null; renderStatus(); schedule(); });
        window.addEventListener('online', () => { schedule(); });
        window.addEventListener('storage', (e) => {
            if (e.key === SHOP_LINK_KEY) { renderStatus(); schedule(); }
        });
    }

    renderStatus();
    if (linked()) schedule();
    return {
        flush, pending, clearVehicle, renderStatus,
        dtcSaved, anomalySaved, recordingSaved,
        stop() { if (timer) clearTimeout(timer); timer = null; },
    };
}

// `storage` no dispara en la misma pestaña; el evento propio ya cubre el
// emparejamiento. Solo se usa para cambios hechos en otra pestaña.

/** Longitud UTF-8 sin depender de Node (`Buffer` no existe en el navegador). */
function BufferByteLength(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
}

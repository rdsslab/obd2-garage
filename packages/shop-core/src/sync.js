/**
 * Motor de sincronización local-first del taller (docs §7).
 *
 * Puro e inyectable: el navegador aporta `transport` (fetch con token) y un
 * adaptador de almacenamiento (localStorage o IndexedDB); las pruebas usan
 * dobles. Contrato del servidor:
 * - `push({device_id, cursor, changes})` → `{accepted, conflicts, rejected, cursor}`
 * - `pull(since, limit)` → `{items, cursor}`
 *
 * Reglas: ids generados en el cliente (UUID v7), `op_id` idempotente,
 * borrados como tombstones y reintento exponencial con jitter.
 */
import { uuidv7 } from './ids.js';

/** Retrocesos: 2 s, 10 s, 1 min, 5 min, 15 min (docs §7.5). */
export const RETRY_DELAYS_MS = Object.freeze([2_000, 10_000, 60_000, 300_000, 900_000]);

export const SYNC_OPS = Object.freeze(['upsert', 'delete']);
export const MAX_BATCH_BYTES_DEFAULT = 5 * 1024 * 1024; // 5 MB (docs §7.2)
export const BATCH_SIZE_DEFAULT = 200;

const ENTITY_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** Adaptador por defecto sobre localStorage (pocas operaciones, sobrevive recargas). */
export function localStorageAdapter(storage = globalThis.localStorage, { key = 'shop.sync.v1' } = {}) {
    const metaKey = `${key}.meta`;
    const opsKey = `${key}.outbox`;
    const readJson = (k, fallback) => {
        try {
            const raw = storage?.getItem(k);
            return raw ? JSON.parse(raw) : fallback;
        } catch { return fallback; }
    };
    const writeJson = (k, value) => {
        try { storage?.setItem(k, JSON.stringify(value)); } catch { /* memoria volátil */ }
    };
    return {
        kind: 'localstorage',
        getMeta(k, fallback = null) { return readJson(`${metaKey}.${k}`, fallback); },
        setMeta(k, value) { writeJson(`${metaKey}.${k}`, value); },
        allOps() { const ops = readJson(opsKey, []); return Array.isArray(ops) ? ops : []; },
        putOp(op) {
            const ops = this.allOps().filter(o => o.opId !== op.opId);
            ops.push(op);
            writeJson(opsKey, ops);
        },
        removeOps(opIds) {
            const ids = new Set(opIds);
            writeJson(opsKey, this.allOps().filter(o => !ids.has(o.opId)));
        },
    };
}

/** Retraso del intento `attempts` (1-indexado) con jitter de hasta +20 %. */
export function retryDelayMs(attempts, random = Math.random) {
    const base = RETRY_DELAYS_MS[Math.min(Math.max(1, attempts) - 1, RETRY_DELAYS_MS.length - 1)];
    return base + Math.floor(random() * base * 0.2);
}

/**
 * Crea el motor.
 *
 * @param {object} options
 * @param {object} options.adapter   almacenamiento (localStorageAdapter o IDB)
 * @param {object} options.transport { push(batch), pull(since, limit) }
 * @param {string} options.deviceId  identificador estable del dispositivo
 * @param {(event: object) => void} [options.onEvent] enqueued|flushed|conflict|rejected|error|applied
 * @param {(change: object) => void} [options.onApply] aplica un cambio del pull
 */
export function createSyncEngine({
    adapter, transport, deviceId,
    batchSize = BATCH_SIZE_DEFAULT,
    maxBatchBytes = MAX_BATCH_BYTES_DEFAULT,
    now = () => Date.now(),
    onEvent = () => {},
    onApply = () => {},
}) {
    if (!adapter?.allOps || !adapter?.putOp || !adapter?.removeOps || !adapter?.getMeta || !adapter?.setMeta) {
        throw new Error('El adaptador debe implementar allOps, putOp, removeOps, getMeta y setMeta');
    }
    if (!transport?.push || !transport?.pull) {
        throw new Error('El transporte debe implementar push y pull');
    }
    const device = String(deviceId ?? '').slice(0, 64);
    if (!device) throw new Error('deviceId es obligatorio');

    const emit = (type, payload = {}) => onEvent({ type, at: now(), ...payload });
    const pendingCount = () => adapter.allOps().length;
    const getCursor = () => Number(adapter.getMeta('cursor', 0)) || 0;

    /**
     * Encola una operación. Repetir el mismo `opId` no la duplica.
     * `entity`, `op` e `id` son obligatorios; `data` para upserts.
     */
    function enqueue({ opId = null, entity, op = 'upsert', id, data = null, baseRev = null } = {}) {
        if (!ENTITY_RE.test(String(entity ?? ''))) throw new Error('Entidad de sincronización inválida');
        if (!SYNC_OPS.includes(op)) throw new Error('Operación de sincronización inválida');
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id ?? ''))) {
            throw new Error('El id debe ser un UUID');
        }
        const wantedId = String(opId ?? '');
        const existing = adapter.allOps().find(o => wantedId && o.opId === wantedId);
        if (existing) return existing;
        const record = {
            opId: wantedId || uuidv7(),
            entity, op,
            id: String(id),
            data: op === 'upsert' ? (data ?? {}) : null,
            baseRev: Number.isInteger(baseRev) ? baseRev : null,
            deviceId: device,
            attempts: 0,
            nextAttemptAt: 0,
            createdAt: now(),
            lastError: null,
        };
        adapter.putOp(record);
        emit('enqueued', { opId: record.opId, entity, op, pending: pendingCount() });
        return record;
    }

    const toChange = (record) => ({
        op_id: record.opId,
        entity: record.entity,
        op: record.op,
        id: record.id,
        base_rev: record.baseRev,
        data: record.data,
    });

    /** Parte la cola en lotes por número de ops y bytes estimados. */
    function makeBatches(ops) {
        const batches = [];
        let current = [];
        let bytes = 0;
        for (const record of ops) {
            const size = JSON.stringify(toChange(record)).length;
            const limit = Math.max(1024, Number(maxBatchBytes) || MAX_BATCH_BYTES_DEFAULT);
            if (current.length >= (Number(batchSize) || BATCH_SIZE_DEFAULT) || (current.length && bytes + size > limit)) {
                batches.push(current);
                current = [];
                bytes = 0;
            }
            current.push(record);
            bytes += size;
        }
        if (current.length) batches.push(current);
        return batches;
    }

    /**
     * Vacía la cola contra el servidor. Sin `force`, respeta el reintento
     * programado de cada operación. Si el transporte falla, programa
     * retroceso exponencial y no intenta el resto de lotes (el orden importa).
     *
     * El cursor del push response es informativo y NO se adopta: el cursor
     * local pertenece al pull ("última seq aplicada a las stores locales") y
     * adoptar el del servidor saltaría cambios de otros dispositivos.
     */
    async function flush({ force = false } = {}) {
        const stamp = now();
        const due = adapter.allOps()
            .filter(record => force || record.nextAttemptAt <= stamp)
            .sort((a, b) => a.createdAt - b.createdAt);
        if (!due.length) return { flushed: 0, pending: pendingCount() };

        let flushed = 0;
        for (const batch of makeBatches(due)) {
            try {
                const res = await transport.push({ device_id: device, cursor: getCursor(), changes: batch.map(toChange) });
                const done = batch.map(record => record.opId);
                adapter.removeOps(done);
                flushed += done.length;
                for (const conflict of res?.conflicts ?? []) emit('conflict', conflict);
                for (const rejected of res?.rejected ?? []) emit('rejected', rejected);
            } catch (error) {
                const message = String(error?.message ?? error ?? 'fallo de red');
                for (const record of batch) {
                    record.attempts += 1;
                    record.lastError = message;
                    record.nextAttemptAt = now() + retryDelayMs(record.attempts);
                    adapter.putOp(record);
                }
                emit('error', { error: message, pending: pendingCount() });
                break;
            }
        }
        emit('flushed', { flushed, pending: pendingCount() });
        return { flushed, pending: pendingCount() };
    }

    /**
     * Trae cambios desde el cursor y los entrega a `onApply` EN ORDEN y de
     * forma secuencial: si `onApply` es asíncrono (IndexedDB), el cursor solo
     * avanza cuando la página entera quedó aplicada.
     */
    async function pull({ limit = 500 } = {}) {
        const res = await transport.pull(getCursor(), Math.min(Math.max(1, Number(limit) || 500), 500));
        for (const change of res?.items ?? []) await onApply(change);
        const serverCursor = Number(res?.cursor);
        if (Number.isFinite(serverCursor) && serverCursor >= getCursor()) {
            adapter.setMeta('cursor', serverCursor);
        }
        emit('pulled', { applied: (res?.items ?? []).length, cursor: getCursor() });
        return res;
    }

    return {
        enqueue,
        flush,
        pull,
        pending: pendingCount,
        status() { return { pending: pendingCount(), cursor: getCursor(), deviceId: device }; },
    };
}

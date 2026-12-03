/**
 * Cola local de operaciones para la futura sincronización con el taller.
 *
 * Todavía no hay servidor en la PWA personal, pero el formato se fija aquí:
 * cada operación lleva un `opId` idempotente, el tipo de entidad, la acción
 * (`upsert`/`delete`), el vehículo y el cuerpo. La cola se guarda en
 * localStorage (son pocas operaciones) y sobrevive a recargas; si el
 * almacenamiento está bloqueado, trabaja en memoria.
 */
export const OUTBOX_KEY = 'obd.outbox.v1';
export const OUTBOX_LIMIT = 500;

const text = (value, max = 80) => String(value ?? '').trim().slice(0, max);

const newOpId = () => {
    try {
        if (globalThis.crypto?.randomUUID) return `op-${crypto.randomUUID()}`;
    } catch { /* ignore */ }
    return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
};

const ENTITY = /^[a-z][a-z0-9_]{0,39}$/;
const ACTION = new Set(['upsert', 'delete']);

export class Outbox {
    constructor(storage = globalThis.localStorage, { key = OUTBOX_KEY, limit = OUTBOX_LIMIT } = {}) {
        this.storage = storage;
        this.key = key;
        this.limit = Math.max(1, Number(limit) || OUTBOX_LIMIT);
        this.memory = null;
    }

    read() {
        let raw = null;
        try { raw = this.storage?.getItem(this.key) ?? null; } catch { /* blocked */ }
        if (raw == null && this.memory != null) raw = this.memory;
        if (raw == null) return [];
        try {
            const list = JSON.parse(raw);
            return Array.isArray(list) ? list.filter(op => op && op.opId && ENTITY.test(op.entity)) : [];
        } catch { return []; }
    }

    write(list) {
        const clean = (Array.isArray(list) ? list : []).slice(-this.limit);
        this.memory = JSON.stringify(clean);
        try { this.storage?.setItem(this.key, this.memory); } catch { /* keep in memory */ }
        return clean;
    }

    /** Encola una operación; repetir el mismo `opId` no la duplica. */
    enqueue({ opId = newOpId(), entity, action = 'upsert', profileId = null, payload = null, createdAt = Date.now() } = {}) {
        const name = text(entity, 40);
        if (!ENTITY.test(name)) throw new Error('Entidad de sincronización inválida');
        if (!ACTION.has(action)) throw new Error('Acción de sincronización inválida');
        const list = this.read();
        const id = text(opId, 80) || newOpId();
        if (list.some(op => op.opId === id)) return list.find(op => op.opId === id);
        const op = {
            opId: id, entity: name, action,
            profileId: profileId ? String(profileId) : null,
            payload, createdAt: Number(createdAt) || Date.now(), attempts: 0, lastError: null,
        };
        list.push(op);
        this.write(list);
        return op;
    }

    list() { return this.read(); }

    size() { return this.read().length; }

    /** Marca operaciones como enviadas y las saca de la cola. */
    ack(opIds) {
        const ids = new Set((Array.isArray(opIds) ? opIds : [opIds]).filter(Boolean).map(String));
        if (!ids.size) return 0;
        const before = this.read();
        const after = before.filter(op => !ids.has(op.opId));
        this.write(after);
        return before.length - after.length;
    }

    /** Anota un fallo de envío para reintentar más tarde. */
    fail(opId, error = '') {
        const id = String(opId || '');
        const list = this.read();
        const op = list.find(x => x.opId === id);
        if (!op) return null;
        op.attempts = (Number(op.attempts) || 0) + 1;
        op.lastError = text(error, 200) || null;
        this.write(list);
        return op;
    }

    clear() {
        this.memory = JSON.stringify([]);
        try { this.storage?.setItem(this.key, this.memory); } catch { /* blocked */ }
    }

    stats() {
        const list = this.read();
        return {
            pending: list.length,
            failed: list.filter(op => op.attempts > 0).length,
            oldest: list.length ? Math.min(...list.map(op => Number(op.createdAt) || Infinity)) : null,
        };
    }
}

/**
 * Caché de lectura local (docs §7.4): una proyección de `change_log` en el
 * dispositivo. Las entidades se aplican en orden de `seq` desde /sync/pull,
 * así que el estado final coincide con el del servidor; las vistas la leen
 * cuando no hay red.
 *
 * Puro e inyectable: el navegador aporta el adaptador IndexedDB y las pruebas
 * uno en memoria. Todos los métodos son asíncronos para que ambas interfaces
 * sean idénticas.
 */

/** Entidades que se replican y se guardan localmente (docs §7.4). */
export const READ_ENTITIES = Object.freeze([
    'vehicle', 'customer', 'maintenance_plan', 'fuel_entry', 'expense', 'maintenance_record',
]);

/** Adaptador en memoria (pruebas y entornos sin IndexedDB). */
export function memoryCacheAdapter() {
    const stores = new Map();
    const table = (name) => {
        if (!stores.has(name)) stores.set(name, new Map());
        return stores.get(name);
    };
    return {
        kind: 'memory',
        async put(store, id, data) { table(store).set(String(id), data); },
        async remove(store, id) { table(store).delete(String(id)); },
        async get(store, id) { return table(store).get(String(id)) ?? null; },
        async getAll(store) { return [...table(store).values()]; },
        async getMeta(key, fallback = null) { return table('meta').get(String(key)) ?? fallback; },
        async setMeta(key, value) { table('meta').set(String(key), value); },
        async getComputed(key) { return table('computed').get(String(key)) ?? null; },
        async putComputed(key, value) { table('computed').set(String(key), value); },
        async clear() { stores.clear(); },
    };
}

/**
 * Adaptador IndexedDB: un almacén por entidad + `computed` (respuestas
 * calculadas, p. ej. catálogos) + `meta` (cursor y hora de sincronización).
 */
export function idbCacheAdapter({
    name = 'shop.cache.v1',
    entities = READ_ENTITIES,
    indexedDB = globalThis.indexedDB,
} = {}) {
    if (!indexedDB) throw new Error('IndexedDB no está disponible en este entorno');
    const storeNames = [...new Set([...entities, 'computed', 'meta'])];

    let opening = null;
    const open = () => {
        if (!opening) {
            opening = new Promise((resolve, reject) => {
                const req = indexedDB.open(name, 1);
                req.onupgradeneeded = () => {
                    for (const store of storeNames) {
                        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error ?? new Error('No se pudo abrir IndexedDB'));
                req.onblocked = () => reject(new Error('IndexedDB bloqueada por otra pestaña'));
            });
        }
        return opening;
    };

    /** Ejecuta `fn(tx)` y resuelve con el resultado de la petición al cerrar. */
    const run = async (stores, mode, fn) => {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(stores, mode);
            let out;
            try { out = fn(tx); } catch (error) { reject(error); return; }
            tx.oncomplete = () => resolve(out?.result !== undefined ? out.result : out);
            tx.onerror = () => reject(tx.error ?? new Error('transacción IndexedDB falló'));
            tx.onabort = () => reject(tx.error ?? new Error('transacción IndexedDB abortada'));
        });
    };

    return {
        kind: 'indexeddb',
        put(store, id, data) { return run([store], 'readwrite', tx => tx.objectStore(store).put(data, String(id))); },
        remove(store, id) { return run([store], 'readwrite', tx => tx.objectStore(store).delete(String(id))); },
        get(store, id) { return run([store], 'readonly', tx => tx.objectStore(store).get(String(id))); },
        getAll(store) { return run([store], 'readonly', tx => tx.objectStore(store).getAll()); },
        getMeta(key, fallback = null) {
            return run(['meta'], 'readonly', tx => tx.objectStore('meta').get(String(key)))
                .then(value => value ?? fallback);
        },
        setMeta(key, value) { return run(['meta'], 'readwrite', tx => tx.objectStore('meta').put(value, String(key))); },
        /** Respuestas calculadas: getComputed devuelve el JSON entero guardado. */
        getComputed(key) { return run(['computed'], 'readonly', tx => tx.objectStore('computed').get(String(key))); },
        putComputed(key, value) { return run(['computed'], 'readwrite', tx => tx.objectStore('computed').put(value, String(key))); },
        clear() { return run(storeNames, 'readwrite', tx => storeNames.map(s => tx.objectStore(s).clear())); },
        close() {
            if (opening) opening.then(db => db.close()).catch(() => {});
            opening = null;
        },
    };
}

/**
 * Crea la caché de lectura sobre un adaptador.
 *
 * `apply(change)` consume los items de /sync/pull (`{ entity, op, id, data }`):
 * upsert guarda el payload completo y delete elimina la fila (tombstone).
 * Las entidades desconocidas se ignoran sin fallar para tolerar versiones
 * distintas entre cliente y servidor.
 */
export function createReadCache({ adapter, entities = READ_ENTITIES } = {}) {
    for (const method of ['put', 'remove', 'get', 'getAll', 'getMeta', 'setMeta']) {
        if (typeof adapter?.[method] !== 'function') {
            throw new Error(`El adaptador debe implementar ${method}`);
        }
    }
    const known = new Set(entities);

    async function apply(change) {
        const entity = String(change?.entity ?? '');
        const id = String(change?.id ?? '');
        if (!known.has(entity) || !id) return { entity, applied: false };
        if (change.op === 'delete') {
            await adapter.remove(entity, id);
            return { entity, applied: true };
        }
        if (change.op === 'upsert' && change.data && typeof change.data === 'object') {
            await adapter.put(entity, id, change.data);
            return { entity, applied: true };
        }
        return { entity, applied: false };
    }

    const get = (entity, id) => adapter.get(entity, String(id));

    /**
     * Lista con los mismos órdenes que el servidor (docs §8.4): filter por
     * campo exacto o predicado, orden por campo con dirección y tope.
     */
    async function list(entity, { filter = null, sortBy = 'updatedAt', direction = 'desc', limit = Infinity } = {}) {
        let rows = await adapter.getAll(entity);
        if (typeof filter === 'function') rows = rows.filter(filter);
        else if (filter && typeof filter === 'object') {
            const entries = Object.entries(filter);
            rows = rows.filter(row => entries.every(([key, value]) => (row?.[key] ?? null) === (value ?? null)));
        }
        const dir = direction === 'asc' ? 1 : -1;
        rows.sort((a, b) => {
            const ka = a?.[sortBy] ?? '';
            const kb = b?.[sortBy] ?? '';
            if (ka < kb) return -1 * dir;
            if (ka > kb) return 1 * dir;
            return String(a?.id ?? '') < String(b?.id ?? '') ? -1 * dir : 1 * dir;
        });
        return Number.isFinite(limit) && limit > 0 ? rows.slice(0, limit) : rows;
    }

    return {
        apply,
        get,
        list,
        getMeta: (key, fallback) => adapter.getMeta(key, fallback),
        setMeta: (key, value) => adapter.setMeta(key, value),
        getCursor: async () => Number(await adapter.getMeta('cursor', 0)) || 0,
        setCursor: (seq) => adapter.setMeta('cursor', Number(seq) || 0),
        getComputed: (key) => adapter.getComputed?.(key) ?? null,
        putComputed: (key, value) => adapter.putComputed?.(key, value),
        clear: () => adapter.clear?.(),
        entities: [...known],
    };
}

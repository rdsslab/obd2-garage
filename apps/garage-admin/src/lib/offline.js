/**
 * Cola de escritura (localStorage) y caché de lectura (IndexedDB) para el modo
 * local-first de la PWA de taller.
 *
 * La cola guarda operaciones pendientes con `op_id` (UUID v7) para que el
 * `/sync/push` sea idempotente; la caché guarda la última respuesta de cada
 * lectura para poder abrir la app sin red.
 */

const QUEUE_KEY = 'garage.queue';
const DB_NAME = 'garage-cache';
const DB_VERSION = 1;
const STORE = 'reads';

const uuidv7 = () => {
    const time = Date.now();
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    const timeHex = time.toString(16).padStart(12, '0');
    return `${timeHex.slice(-8)}-${hex.slice(0, 4)}-7${hex.slice(4, 7)}-8${hex.slice(7, 10)}-${hex.slice(10)}`;
};

class OfflineQueue {
    #listeners = new Set();

    read() {
        try {
            const raw = localStorage.getItem(QUEUE_KEY);
            const value = raw ? JSON.parse(raw) : [];
            return Array.isArray(value) ? value : [];
        } catch {
            return [];
        }
    }

    write(items) {
        try {
            localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
        } catch { /* almacenamiento lleno */ }
        for (const listener of this.#listeners) listener(items.length);
    }

    count() {
        return this.read().length;
    }

    subscribe(listener) {
        this.#listeners.add(listener);
        listener(this.count());
        return () => this.#listeners.delete(listener);
    }

    enqueue({ resource, body, entity = null, op = 'upsert', id = null }) {
        const items = this.read();
        items.push({
            op_id: uuidv7(),
            resource,
            body,
            entity,
            op,
            id,
            createdAt: new Date().toISOString(),
        });
        this.write(items);
    }

    drain() {
        const items = this.read();
        this.write([]);
        return items;
    }

    clear() {
        this.write([]);
    }
}

export const offlineQueue = new OfflineQueue();

const openDatabase = () => new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB no disponible'));
        return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});

class ReadCache {
    async set(key, value) {
        try {
            const db = await openDatabase();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE, 'readwrite');
                tx.objectStore(STORE).put({ key, value, at: Date.now() }, key);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
            db.close();
        } catch { /* la caché es mejor esfuerzo */ }
    }

    async get(key) {
        try {
            const db = await openDatabase();
            const value = await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE, 'readonly');
                const request = tx.objectStore(STORE).get(key);
                request.onsuccess = () => resolve(request.result ?? null);
                request.onerror = () => reject(request.error);
            });
            db.close();
            return value?.value ?? null;
        } catch {
            return null;
        }
    }
}

export const readCache = new ReadCache();

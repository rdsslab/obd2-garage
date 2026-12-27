/**
 * Estado global de la PWA (Svelte 5 runes): sesión, organización activa,
 * datos cacheados y cola de sincronización.
 */
import { call, read, session } from './api.js';
import { offlineQueue, readCache } from './offline.js';

const TOKEN_KEY = 'garage.token';

class GarageState {
    token = $state(session.load()?.token ?? null);
    user = $state(session.load()?.user ?? null);
    organizations = $state([]);
    orgId = $state(session.load()?.orgId ?? null);
    view = $state('vehicles');
    selectedVehicleId = $state(null);
    online = $state(typeof navigator === 'undefined' ? true : navigator.onLine);
    syncing = $state(false);
    pending = $state(offlineQueue.count());
    error = $state(null);

    get isAuthenticated() {
        return Boolean(this.token);
    }

    get organization() {
        return this.organizations.find((org) => org.id === this.orgId) ?? null;
    }

    init() {
        if (typeof window === 'undefined') return;
        window.addEventListener('online', () => {
            this.online = true;
            this.sync().catch(() => {});
        });
        window.addEventListener('offline', () => { this.online = false; });
        offlineQueue.subscribe((count) => { this.pending = count; });
    }

    async login(email, password) {
        const data = await call('/auth/login', { method: 'POST', body: { email, password } });
        this.setSession({ token: data.token, user: data.user, orgId: data.org?.id ?? null });
        await this.loadOrganizations();
        return data;
    }

    async register(payload) {
        const data = await call('/auth/register', { method: 'POST', body: payload });
        this.setSession({ token: data.token, user: data.user, orgId: data.org?.id ?? null });
        await this.loadOrganizations();
        return data;
    }

    setSession({ token, user, orgId }) {
        this.token = token ?? null;
        this.user = user ?? null;
        this.orgId = orgId ?? this.orgId;
        session.save({ token: this.token, user: this.user, orgId: this.orgId });
    }

    logout() {
        this.token = null;
        this.user = null;
        this.orgId = null;
        this.organizations = [];
        session.clear();
        offlineQueue.clear();
    }

    async loadOrganizations() {
        if (!this.token) return [];
        const data = await read('/orgs/list');
        this.organizations = data?.items ?? [];
        if (!this.orgId && this.organizations.length) this.orgId = this.organizations[0].id;
        if (this.orgId) session.save({ token: this.token, user: this.user, orgId: this.orgId });
        return this.organizations;
    }

    selectOrganization(orgId) {
        this.orgId = orgId;
        session.save({ token: this.token, user: this.user, orgId });
    }

    /** Lista con caché offline: primero red, si falla la caché IndexedDB. */
    async list(resource, query = {}, { cacheKey = resource } = {}) {
        if (!this.online) {
            const cached = await readCache.get(cacheKey);
            if (cached) return cached;
            throw new Error('Sin conexión y sin datos en caché');
        }
        try {
            const data = await read(resource, query);
            await readCache.set(cacheKey, data);
            return data;
        } catch (error) {
            const cached = await readCache.get(cacheKey);
            if (cached) return cached;
            throw error;
        }
    }

    /**
     * Escritura local-first: si hay red va directa; si no, se encola con un
     * `op_id` UUID v7 y se sincroniza después (`/sync/push`).
     */
    async mutate(resource, body, { entity, op = 'upsert', id } = {}) {
        if (!this.online) {
            offlineQueue.enqueue({ resource, body, entity, op, id });
            this.pending = offlineQueue.count();
            return { queued: true };
        }
        try {
            return await call(resource, { method: 'POST', body });
        } catch (error) {
            if (error.status === 0 || /Failed to fetch|NetworkError/i.test(String(error?.message))) {
                offlineQueue.enqueue({ resource, body, entity, op, id });
                this.pending = offlineQueue.count();
                return { queued: true };
            }
            throw error;
        }
    }

    async sync() {
        if (!this.online || this.syncing) return { skipped: true };
        this.syncing = true;
        try {
            const queue = offlineQueue.drain();
            let pushed = 0;
            for (const item of queue) {
                try {
                    await call(item.resource, { method: 'POST', body: item.body });
                    pushed += 1;
                } catch {
                    offlineQueue.enqueue(item);
                }
            }
            // Pull de cambios del servidor (cursor seq por organización).
            const cursor = Number(localStorage.getItem('garage.cursor') ?? 0);
            const pull = await read('/sync/pull', { since: cursor, limit: 500 });
            if (pull?.cursor) localStorage.setItem('garage.cursor', String(pull.cursor));
            this.pending = offlineQueue.count();
            return { pushed, pulled: pull?.items?.length ?? 0 };
        } finally {
            this.syncing = false;
        }
    }
}

export const garage = new GarageState();

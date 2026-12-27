/**
 * Service worker de la PWA de taller (`/garage-admin/`).
 *
 * Precachea el shell (HTML/CSS/JS/manifest/iconos) para abrir la app sin red.
 * La API NUNCA se cachea aquí: las lecturas offline viven en IndexedDB y las
 * escrituras en la cola de localStorage (ver `src/lib/offline.js`).
 */
const CACHE = 'garage-admin-v1';
const BASE = '/garage-admin/';
const SHELL = [
    BASE,
    `${BASE}index.html`,
    `${BASE}manifest.webmanifest`,
    `${BASE}icons/icon.svg`,
    `${BASE}icons/icon-any-192.png`,
    `${BASE}icons/icon-any-512.png`,
    `${BASE}icons/icon-maskable-192.png`,
    `${BASE}icons/icon-maskable-512.png`,
];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    // La API y el runtime de OpenFusionAPI nunca se cachean.
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/openfusionapi/')) return;
    if (!url.pathname.startsWith(BASE)) return;

    event.respondWith((async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        try {
            const response = await fetch(request);
            if (response.ok && response.type === 'basic') {
                const cache = await caches.open(CACHE);
                cache.put(request, response.clone());
            }
            return response;
        } catch (error) {
            const fallback = await caches.match(`${BASE}index.html`);
            if (fallback) return fallback;
            throw error;
        }
    })());
});

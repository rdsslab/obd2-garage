/**
 * Service Worker mínimo de la PWA de taller (fase 3.3).
 *
 * Cachea solo el shell estático (mismo origen, sin /api): la app arranca sin
 * red, pero los datos todavía no se guardan localmente — eso llega con la
 * fase de IndexedDB + outbox. Nunca se cachea la API ni /health.
 */
const CACHE = 'shop-shell-v1';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim()),
    );
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;
    event.respondWith(
        caches.match(event.request).then(cached => cached
            || fetch(event.request).then(res => {
                const copy = res.clone();
                caches.open(CACHE).then(cache => cache.put(event.request, copy)).catch(() => {});
                return res;
            }).catch(() => cached)),
    );
});

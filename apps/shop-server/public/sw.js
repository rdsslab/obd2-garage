/**
 * Service Worker de la PWA de taller.
 *
 * Precachea el shell estático Y los módulos puros de /vendor/shop-core/ que
 * importa app.js, para que el arranque sin red funcione de verdad. Los datos
 * nunca pasan por aquí: escrituras por la cola del motor y lecturas por la
 * caché de lectura (IndexedDB). Nunca se cachea la API ni /health.
 */
const CACHE = 'shop-shell-v2';
const SHELL = [
    '/', '/index.html', '/styles.css', '/app.js', '/icon.svg', '/manifest.webmanifest',
    '/vendor/shop-core/index.js', '/vendor/shop-core/ids.js', '/vendor/shop-core/roles.js',
    '/vendor/shop-core/validate.js', '/vendor/shop-core/sync.js',
    '/vendor/shop-core/readcache.js', '/vendor/shop-core/schemas.js',
];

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

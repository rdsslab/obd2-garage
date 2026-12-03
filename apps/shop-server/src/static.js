/**
 * Servidor de archivos estáticos para la PWA de taller.
 *
 * La PWA de taller se sirve desde ESTE servidor (docs §11.4): nunca en
 * GitHub Pages. Es mismo-origen, así que la API no necesita CORS para ella.
 *
 * Seguridad: rutas resueltas dentro de `public/`, sin `..`, solo extensiones
 * conocidas, y *fallback* a index.html para rutas SPA sin extensión.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json',
    '.woff2': 'font/woff2',
};

export function createStatic({ root, mounts = [], log = () => {} }) {
    const rootDir = path.resolve(root);
    const mounted = mounts.map(({ prefix, dir }) => ({
        prefix: `/${prefix.replace(/^\/+|\/+$/g, '')}/`,
        dir: path.resolve(dir),
    })).filter(m => m.prefix !== '//');

    /** Resuelve una URL a un archivo dentro de una raíz, sin escapes. */
    const resolveIn = (baseDir, urlPath) => {
        const relative = decodeURIComponent(urlPath)
            .replace(/^\/+/, '')
            .split('/')
            .filter(segment => segment && segment !== '.' && segment !== '..');
        return path.join(baseDir, ...relative);
    };

    const safePath = (urlPath) => resolveIn(rootDir, urlPath);

    /** ¿A qué raíz pertenece la URL? `null` si a ninguna montura. */
    const mountFor = (pathname) => {
        for (const m of mounted) {
            if (pathname.startsWith(m.prefix)) {
                return { dir: m.dir, relative: pathname.slice(m.prefix.length - 1) };
            }
        }
        return null;
    };

    const send = (res, status, body, headers = {}) => {
        res.writeHead(status, headers);
        res.end(body);
    };

    return async function serveStatic(req, res) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return false;

        const url = new URL(req.url, 'http://localhost');
        const pathname = url.pathname;
        if (pathname.startsWith('/api/')) return false;
        if (pathname === '/health') return false; // reservado a la API

        // Monturas de módulos compartidos (p. ej. /vendor/shop-core/).
        const mount = mountFor(pathname);
        if (mount) {
            const file = resolveIn(mount.dir, mount.relative);
            const ext = path.extname(file).toLowerCase();
            if (!ext || !MIME[ext]) {
                send(res, 404, 'Tipo de archivo no permitido', { 'Content-Type': 'text/plain; charset=utf-8' });
                return true;
            }
            try {
                const info = await stat(file);
                if (!info.isFile()) throw new Error('no archivo');
                send(res, 200, await readFile(file), {
                    'Content-Type': MIME[ext],
                    'Cache-Control': 'no-cache',
                    'X-Content-Type-Options': 'nosniff',
                });
            } catch {
                send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
            }
            return true;
        }

        const ext = path.extname(pathname).toLowerCase();
        const target = ext ? safePath(pathname) : path.join(rootDir, 'index.html');
        const targetExt = path.extname(target).toLowerCase();

        if (ext && !MIME[targetExt]) {
            send(res, 404, 'Tipo de archivo no permitido', { 'Content-Type': 'text/plain; charset=utf-8' });
            return true;
        }

        try {
            const info = await stat(target);
            if (!info.isFile()) throw new Error('no archivo');
            const body = await readFile(target);
            log('info', `static ${pathname} 200`);
            send(res, 200, body, {
                'Content-Type': MIME[targetExt] ?? 'application/octet-stream',
                // El shell cambia en cada release: nunca cachear en exceso.
                'Cache-Control': 'no-cache',
                'X-Content-Type-Options': 'nosniff',
            });
            return true;
        } catch {
            if (ext) {
                // Un archivo pedido con extensión que no existe: 404 real.
                send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
                return true;
            }
            // Ruta SPA sin extensión: el shell toma el control.
            try {
                const body = await readFile(path.join(rootDir, 'index.html'));
                send(res, 200, body, {
                    'Content-Type': MIME['.html'],
                    'Cache-Control': 'no-cache',
                    'X-Content-Type-Options': 'nosniff',
                });
            } catch {
                send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
            }
            return true;
        }
    };
}

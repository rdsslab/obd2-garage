/**
 * Handlers de archivos estáticos: sirve la PWA del taller.
 * OpenFusionAPI sirve archivos estáticos desde el directorio configurado.
 */
import { asyncHandler } from './utils.js';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

export function registerStaticHandlers(app, prefix) {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const staticDir = path.join(__dirname, '..', 'static');
    const shopCoreSrc = path.dirname(fileURLToPath(import.meta.resolve('@obd2/shop-core')));

    // Servir archivos estáticos de la PWA
    app.get(`${prefix}/*`, asyncHandler(async (req, res) => {
        // No interceptar rutas de API
        if (req.path.startsWith(`${prefix}/`)) {
            const apiPath = req.path.slice(prefix.length);
            if (apiPath.startsWith('/vehicles') ||
                apiPath.startsWith('/fuel-entries') ||
                apiPath.startsWith('/expenses') ||
                apiPath.startsWith('/maintenance') ||
                apiPath.startsWith('/dtc-events') ||
                apiPath.startsWith('/anomalies') ||
                apiPath.startsWith('/recordings') ||
                apiPath.startsWith('/attachments') ||
                apiPath.startsWith('/vehicle-links') ||
                apiPath.startsWith('/sync') ||
                apiPath.startsWith('/reminders') ||
                apiPath.startsWith('/notifications') ||
                apiPath.startsWith('/billing') ||
                apiPath.startsWith('/admin') ||
                apiPath.startsWith('/auth') ||
                apiPath.startsWith('/org') ||
                apiPath.startsWith('/locations') ||
                apiPath.startsWith('/members')) {
                // Dejar que otros handlers manejen la API
                return;
            }
        }

        // Servir archivo estático
        const requestedPath = req.path.replace(prefix, '') || '/index.html';
        const filePath = path.join(staticDir, requestedPath);

        // Security: prevent directory traversal
        if (!filePath.startsWith(staticDir)) {
            return res.status(403).send('Forbidden');
        }

        // Check if file exists
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            // SPA fallback: serve index.html for client-side routing
            const indexPath = path.join(staticDir, 'index.html');
            if (fs.existsSync(indexPath)) {
                return sendFile(res, indexPath, 'text/html');
            }
            return res.status(404).send('Not found');
        }

        return sendFile(res, filePath);
    }));

    // Servir módulos de @obd2/shop-core desde /vendor/shop-core/
    app.get(`${prefix}/vendor/shop-core/*`, asyncHandler(async (req, res) => {
        const modulePath = req.path.replace(`${prefix}/vendor/shop-core/`, '');
        const filePath = path.join(shopCoreSrc, modulePath);

        if (!filePath.startsWith(shopCoreSrc)) {
            return res.status(403).send('Forbidden');
        }

        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            return res.status(404).send('Not found');
        }

        return sendFile(res, filePath);
    }));
}

function sendFile(res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.ico': 'image/x-icon',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
        '.txt': 'text/plain; charset=utf-8',
        '.map': 'application/json',
    };

    const mime = mimeTypes[ext] || 'application/octet-stream';
    const stat = fs.statSync(filePath);

    res.set('Content-Type', mime);
    res.set('Content-Length', stat.size);
    res.set('Cache-Control', 'public, max-age=31536000, immutable'); // 1 año para assets versionados
    res.set('ETag', `"${stat.size}-${stat.mtimeMs}"`);

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
}
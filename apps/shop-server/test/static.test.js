/**
 * Pruebas del servidor de estáticos de la PWA de taller:
 * shell servido por el propio servidor (nunca GitHub Pages), sin traversal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from './helpers.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

test('estáticos: shell en /, SPA fallback, API intacta y traversal bloqueado', async () => {
    const t = await startApp({ config: {}, publicDir: PUBLIC });
    try {
        const base = t.base;

        // El shell vive en la raíz del servidor del taller.
        const shell = await fetch(`${base}/`);
        assert.equal(shell.status, 200);
        assert.match(shell.headers.get('content-type'), /text\/html/);
        const html = await shell.text();
        assert.match(html, /OBD2 Garage/);
        assert.match(shell.headers.get('cache-control'), /no-cache/);

        // Archivos del shell.
        const css = await fetch(`${base}/styles.css`);
        assert.equal(css.status, 200);
        assert.match(css.headers.get('content-type'), /text\/css/);
        const appJs = await fetch(`${base}/app.js`);
        assert.equal(appJs.status, 200);
        assert.match(appJs.headers.get('content-type'), /javascript/);
        const manifest = await fetch(`${base}/manifest.webmanifest`);
        assert.equal(manifest.status, 200);
        const icon = await fetch(`${base}/icon.svg`);
        assert.equal(icon.status, 200);

        // Ruta SPA sin extensión: el shell toma el control.
        const spa = await fetch(`${base}/cualquier/ruta`);
        assert.equal(spa.status, 200);
        assert.match(await spa.text(), /OBD2 Garage/);

        // Extensión desconocida o archivo inexistente: 404.
        const missing = await fetch(`${base}/no-existe.js`);
        assert.equal(missing.status, 404);
        const badType = await fetch(`${base}/../package.json`);
        assert.ok([400, 404].includes(badType.status));

        // Traversal: sin extensión cae al shell (jamás al archivo pedido).
        for (const evil of ['/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc/passwd', '/../../etc/shadow']) {
            const res = await fetch(`${base}${evil}`);
            const body = await res.text();
            assert.equal(res.status, 200);
            assert.match(body, /OBD2 Garage/); // es el shell, no el archivo
            assert.doesNotMatch(body, /root:/);
        }

        // La API sigue funcionando bajo /api.
        const health = await fetch(`${base}/api/obd2-garage/health`);
        assert.equal(health.status, 200);
        const api404 = await fetch(`${base}/api/obd2-garage/vehicles`);
        assert.equal(api404.status, 401); // protegida

        // /health sigue siendo de la API (no lo capturan los estáticos).
        const rootHealth = await fetch(`${base}/health`);
        assert.equal(rootHealth.status, 200);
        assert.match(await rootHealth.text(), /obd2-garage/);
    } finally {
        await t.close();
    }
});

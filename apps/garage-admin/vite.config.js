import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

/**
 * La PWA se compila a estáticos y se sirve desde `www/garage-admin/` dentro del
 * runtime de OpenFusionAPI (@fastify/static). No hay servidor Node: toda la
 * navegación es del lado del cliente (una sola ruta + vistas internas), de modo
 * que un refresh en cualquier vista funciona sin reglas de rewrite.
 *
 * SvelteKit 3 configura todo desde el plugin (ya no existe `svelte.config.js`).
 */
export default defineConfig({
    plugins: [
        sveltekit({
            adapter: adapter({
                pages: 'build',
                assets: 'build',
                fallback: 'index.html',
                precompress: false,
            }),
            paths: { base: '/garage-admin', relative: false },
        }),
    ],
    build: { sourcemap: true },
    server: {
        // En desarrollo el runtime de OpenFusionAPI vive en :3000.
        proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true } },
    },
});

/**
 * Build the PWA into apps/pwa/dist — no bundler, no dependencies.
 *
 *   dist/index.html              packages/ui/index.html + manifest + import map,
 *                                entry switched to src/main-direct.js (Web Serial)
 *   dist/src/**                  packages/ui/src (shared UI)
 *   dist/vendor/core/*.js        packages/core/src  (bare import "@obdii/core")
 *   dist/vendor/web-serial/*.js  packages/web-serial/src ("@obdii/web-serial")
 *   dist/manifest.webmanifest, dist/sw.js (offline cache), dist/icons/*
 *
 * All paths are relative, so it works at any sub-path (e.g. GitHub Pages
 * https://<user>.github.io/<repo>/).
 *
 * `--demo` builds a local-only variant: the entry becomes main-demo.js, the
 * SimTransport (real captures of the vehicle) is copied in and a banner warns
 * that the data is simulated. Never publish a --demo build.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const demo = process.argv.includes('--demo');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const dist = path.join(here, 'dist');
const UI = path.join(root, 'packages/ui');

// URL pública canónica de la PWA en GitHub Pages (project site). La usan el
// canonical, Open Graph y el sitemap; si algún día hay dominio propio o cambia
// el nombre del repo, solo hay que ajustarla aquí.
const SITE_URL = 'https://rdsslab.github.io/obd2-garage/';

// Analítica agregada y sin cookies (Umami autoalojado), para medir el embudo
// sin romper el posicionamiento local-first. Si se dejan vacías, la PWA no
// carga ningún script de analítica. Para activar (plan de negocio, T1):
// rellenar la URL pública del script de Umami (HTTPS obligatorio) y el id del
// sitio que da el panel, y republicar.
const ANALYTICS_SCRIPT = '';     // p. ej. 'https://m.mi-dominio/script.js'
const ANALYTICS_WEBSITE_ID = ''; // p. ej. '0f1e...-uuid-de-umami'

// Cloudflare Web Analytics (alternativa sin servidor): mide visitas,
// referencias, dispositivos y Web Vitals, pero NO eventos propios, así que
// no sirve para medir instalaciones ni conexiones. Vacío = desactivado.
// Activación: crear el sitio en Cloudflare Web Analytics y pegar su token.
const CF_BEACON_TOKEN = '';      // p. ej. 'a1b2c3...'

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

// 1. Shared UI, core and the Web Serial transport
await cp(path.join(UI, 'src'), path.join(dist, 'src'), {
    recursive: true,
    filter: (src) => !/(main-esp32|esp32-client|esp32-transport)\.js$/.test(src)   // ESP32 firmware only
        && !(demo === false && /main-demo\.js$/.test(src)),                          // local demo only
});
await cp(path.join(root, 'packages/core/src'), path.join(dist, 'vendor/core'), {
    recursive: true,
    filter: (src) => demo || !src.endsWith('sim-transport.js'),     // test/demo only
});
await cp(path.join(root, 'packages/web-serial/src'), path.join(dist, 'vendor/web-serial'), { recursive: true });
await cp(path.join(here, 'public'), dist, { recursive: true });

// 2. index.html for the PWA
const importMap = {
    imports: {
        '@obdii/core': './vendor/core/index.js',
        '@obdii/web-serial': './vendor/web-serial/index.js',
    },
};
let html = await readFile(path.join(UI, 'index.html'), 'utf8');
const entryRe = /\s*<!-- obdii:entry:start[^>]*-->[\s\S]*?<!-- obdii:entry:end -->/;
if (!entryRe.test(html)) throw new Error('Entry marker not found in packages/ui/index.html');
const entry = demo ? 'src/main-demo.js' : 'src/main-direct.js';
html = html.replace(entryRe, `
  <script type="importmap">${JSON.stringify(importMap)}</script>
  <script type="module" src="${entry}"></script>`);
// Build local de demostración: aviso fijo arriba, los datos son simulados.
if (demo) {
    html = html.replace('<body>', `<body>
  <div id="demoBanner">MODO DEMOSTRACIÓN · datos simulados (respuestas reales de tu ECU capturadas) · esta versión es local y no se publica</div>
  <style>
    #demoBanner { background: repeating-linear-gradient(45deg, #b45309, #b45309 12px, #d97706 12px, #d97706 24px);
      color: #fff; font: 700 12px/1.4 system-ui, sans-serif; text-align: center; padding: 6px 10px; }
  </style>`);
}
html = html.replace('<link rel="icon" href="src/icon.svg" type="image/svg+xml">', [
    '<link rel="icon" href="icons/icon.svg" type="image/svg+xml">',
    '  <link rel="apple-touch-icon" href="icons/icon-any-192.png">',
    '  <link rel="manifest" href="manifest.webmanifest">',
    '  <meta name="description" content="Diagnóstico OBD2 / KWP2000 con un ELM327 por Web Serial (Bluetooth o USB)">',
    // SEO: canonical, rastreo y tarjetas al compartir (la URL del og:image debe ser absoluta).
    `  <link rel="canonical" href="${SITE_URL}">`,
    '  <meta name="robots" content="index, follow">',
    `  <meta property="og:type" content="website">`,
    '  <meta property="og:site_name" content="OBD2 Diagnóstico">',
    '  <meta property="og:title" content="OBD2 Diagnóstico — escáner ELM327 en tu navegador">',
    '  <meta property="og:description" content="Lee códigos de error (DTC), ve sensores en tiempo real y registra tanqueos, gastos y mantenimiento de tu vehículo con un adaptador ELM327 por Web Serial. Gratis, sin cuentas: tus datos quedan en tu teléfono.">',
    `  <meta property="og:url" content="${SITE_URL}">`,
    `  <meta property="og:image" content="${SITE_URL}icons/icon-any-512.png">`,
    '  <meta property="og:locale" content="es">',
    '  <meta name="twitter:card" content="summary">',
    '  <meta name="twitter:title" content="OBD2 Diagnóstico — escáner ELM327 en tu navegador">',
    '  <meta name="twitter:description" content="Diagnóstico OBD2 con un ELM327 por Web Serial: códigos de error, sensores en tiempo real y registro de tanqueos y mantenimiento.">',
    `  <meta name="twitter:image" content="${SITE_URL}icons/icon-any-512.png">`,
].join('\n'));
// Versión de la app para el panel de conexión (docs §7.6): la versión del
// paquete identifica la compilación publicada (el hash del SW versiona la caché).
const pkg = JSON.parse(await readFile(path.join(here, 'package.json'), 'utf8'));
html = html.replace('</head>', `  <meta name="app-version" content="${pkg.version}">\n</head>`);
// Datos estructurados para Google (resultado enriquecido de aplicación web).
const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'OBD2 Diagnóstico',
    url: SITE_URL,
    description: 'Diagnóstico OBD2 / KWP2000 con un ELM327 por Web Serial: códigos de error (DTC), sensores en tiempo real y registro de tanqueos, gastos y mantenimiento.',
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Web',
    browserRequirements: 'Requiere un navegador con Web Serial (Chrome o Edge)',
    inLanguage: 'es',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
};
html = html.replace('</head>', `  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>\n</head>`);
if (ANALYTICS_SCRIPT && ANALYTICS_WEBSITE_ID) {
    html = html.replace('</head>',
        `  <script defer src="${ANALYTICS_SCRIPT}" data-website-id="${ANALYTICS_WEBSITE_ID}"></script>\n</head>`);
}
if (CF_BEACON_TOKEN) {
    html = html.replace('</head>', `  <script defer src="https://static.cloudflareinsights.com/static-injections/beacon.min.js" data-cf-beacon='{"token": "${CF_BEACON_TOKEN}"}'></script>\n</head>`);
}
await writeFile(path.join(dist, 'index.html'), html);

// 3. Offline cache: list every file and version the cache by content hash
async function walk(dir) {
    const out = [];
    for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...await walk(p));
        else out.push(p);
    }
    return out;
}
const files = (await walk(dist)).filter(f => !f.endsWith('sw.js'));
const hash = createHash('sha256');
for (const f of files.sort()) hash.update(f).update(await readFile(f));
const version = hash.digest('hex').slice(0, 12);
const assets = ['./', ...files.map(f => './' + path.relative(dist, f).split(path.sep).join('/'))];
const swTemplate = await readFile(path.join(here, 'sw.template.js'), 'utf8');
await writeFile(path.join(dist, 'sw.js'), swTemplate
    .replace('__VERSION__', version)
    .replace('__ASSETS__', JSON.stringify(assets, null, 2)));
await writeFile(path.join(dist, '.nojekyll'), '');

const size = (await Promise.all(files.map(f => stat(f)))).reduce((a, s) => a + s.size, 0);
console.log(`PWA built in apps/pwa/dist — ${files.length} files, ${(size / 1024).toFixed(0)} KB, cache ${version}`);

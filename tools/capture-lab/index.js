#!/usr/bin/env node
/**
 * Laboratorio de capturas (lado desarrollador).
 *
 *   node tools/capture-lab/index.js captura.json            resumen
 *   node tools/capture-lab/index.js captura.json --fixture  respuestas p/ SimTransport
 *   node tools/capture-lab/index.js captura.json --replay   reproduce la ECU capturada
 *   node tools/capture-lab/index.js captura.json --draft    perfil + catálogo borrador
 *
 * Opción común: --marker "ralentí" para quedarse con un solo estado del motor.
 */
import { readFile } from 'node:fs/promises';
import { parseCatalog } from '@obdii/core';
import { summarize, buildFixture, replay, draft } from './lab.js';

const [file, ...rest] = process.argv.slice(2);
if (!file || file.startsWith('-')) {
    console.error('Uso: node tools/capture-lab/index.js <captura.json|catalogo.json> [--fixture|--replay|--draft] [--marker "estado"]');
    process.exit(2);
}

const marker = (() => {
    const i = rest.indexOf('--marker');
    return i >= 0 ? rest[i + 1] : undefined;
})();
const mode = rest.find(a => a.startsWith('--')) ?? '--summary';

const doc = JSON.parse(await readFile(file, 'utf8'));

// Un catálogo publicable se valida y se publica tal cual (no es una captura).
if (doc?.type === 'obdii-ecu-catalog') {
    const r = parseCatalog(doc);
    if (!r.ok) {
        console.error(`Catálogo inválido: ${r.error}`);
        process.exit(1);
    }
    console.log(`Catálogo válido: ${Object.keys(r.profiles).length} perfil(es), ${Object.keys(r.blocks).length} bloque(s)`);
    for (const [key, p] of Object.entries(r.profiles)) {
        console.log(`  ${key} r${p.revision} — ${p.name} (${p.vehicle})`);
        console.log(`    ATSP${p.protocol.atsp} · header ${p.header ?? '—'} · sesiones ${p.sessions.map(s => s.cmd).join(',') || '—'} · bloques ${p.dataBlocks.join(',') || '—'}`);
        const empty = r.blocks && p.dataBlocks.filter(b => (r.blocks[b]?.fields.length ?? 0) === 0);
        if (empty.length) console.log(`    ⚠ bloques sin calibrar: ${empty.join(', ')} (sin datos en vivo hasta rellenar los campos)`);
    }
    console.log('\nListo para publicar como ecu-catalog.json junto a la PWA.');
    process.exit(0);
}

const bundle = doc;

if (mode === '--fixture') {
    const fx = buildFixture(bundle, { marker });
    console.log(JSON.stringify(fx, null, 2));
    process.exit(0);
}

if (mode === '--draft') {
    const d = draft(bundle);
    const outIdx = rest.indexOf('--out');
    if (outIdx >= 0 && rest[outIdx + 1]) {
        // Escritorio directo del catálogo publicable (sin el texto de apoyo)
        const { writeFile } = await import('node:fs/promises');
        await writeFile(rest[outIdx + 1], JSON.stringify(d.catalog, null, 2) + '\n', 'utf8');
        console.log(`Catálogo escrito en ${rest[outIdx + 1]} (${Object.keys(d.catalog.profiles).length} perfil, ${Object.keys(d.catalog.blocks).length} bloques)`);
        console.log('Recuerda calibrar los campos de los bloques antes de publicarlo:');
        for (const [blockId, byMarker] of Object.entries(d.dumps)) {
            console.log(`  bloque ${blockId}: ${Object.keys(byMarker).length} estado(s) capturedos`);
        }
        process.exit(0);
    }
    console.log('── Perfil borrador (ecu-profiles.js) ──');
    console.log(JSON.stringify({ [d.key]: d.profile }, null, 2));
    console.log('\n── Catálogo publicable (ecu-catalog.json) ──');
    console.log(JSON.stringify(d.catalog, null, 2));
    console.log('\n── Bytes crudos por estado (para calibrar offsets) ──');
    for (const [blockId, byMarker] of Object.entries(d.dumps)) {
        console.log(`\nBloque ${blockId}:`);
        for (const [m, hex] of Object.entries(byMarker)) console.log(`  ${m}: ${hex}`);
    }
    console.log('\nLos campos del bloque quedan vacíos a propósito: la escala de cada');
    console.log('byte se decide comparando estos volcados con valores conocidos.');
    process.exit(0);
}

if (mode === '--replay') {
    const fx = buildFixture(bundle, { marker });
    console.log(`Fixture: ${fx.used} comandos reproducibles (${fx.skippedAt} AT omitidos)`);
    const r = await replay(fx, { profileKey: process.env.PROFILE ?? null });
    console.log(`Modo: ${r.mode}  Protocolo: ${r.protocol}`);
    if (r.dtcs) {
        console.log(`DTCs (${r.dtcs.source}): ${r.dtcs.dtcs.map(d => d.code).join(', ') || 'ninguno'}`);
        if (r.dtcs.errors?.length) console.log(`  errores: ${r.dtcs.errors.join(' | ')}`);
    }
    if (r.live) {
        console.log(`Tiempo real (${r.liveSource ?? '?'}):`);
        for (const f of r.live.fields) console.log(`  ${f.name}: ${f.value} ${f.unit}${f.confirmed ? '' : '  (sin confirmar)'}`);
    } else {
        console.log('Tiempo real: sin datos (¿perfil sin bloques calibrados?)');
    }
    if (r.ecuInfo?.entries?.length) {
        console.log(`Identificación: ${r.ecuInfo.entries.filter(e => !e.empty).map(e => e.text).join(' / ') || '(sin programar)'}`);
    }
    if (r.errors.length) console.log(`Errores: ${r.errors.join(' | ')}`);
    process.exit(0);
}

// resumen por defecto
const s = summarize(bundle);
console.log(`Captura ${s.captureId}  (${s.createdAt})`);
if (s.lineage) {
    console.log(`Serie ${s.lineage.id} · intento n.º ${s.lineage.attempt}${s.lineage.supersedes ? ` · sustituye a ${s.lineage.supersedes}` : ''}`);
}
console.log(`App ${s.app?.version ?? '?'} / ${s.app?.platform ?? '?'}`);
console.log(`Adaptador: ${s.device?.adapter ?? '?'}  Protocolo: ${s.device?.protocol ?? '?'}  Modo: ${s.device?.mode ?? '?'}`);
console.log(`Perfil: ${s.profile ? `${s.profile.key} — ${s.profile.name}` : '(ninguno)'}`);
const v = s.vehicle;
console.log(`Vehículo: ${[v.brand, v.model, v.year, v.country, v.engine].filter(Boolean).join(' ') || '(sin datos)'}`);
if (v.notes) console.log(`Notas: ${v.notes}`);
console.log(`Anonimización: ${s.redaction?.identifiers ? 'VIN y serie INCLUIDOS' : 'VIN y serie anonimizados'}`);
console.log(`${s.frames} fotogramas${s.truncated ? ' (CORTADA por límites)' : ''}: ${JSON.stringify(s.byStatus)}`);
console.log(`Estados anotados: ${s.markers.join(', ') || '(ninguno)'}`);
console.log(`\nCon respuesta (${s.answered.length}): ${s.answered.join(', ')}`);
if (s.refused.length) console.log(`\nRechazados NRC (${s.refused.length}): ${s.refused.join(', ')}`);
if (s.timeouts.length) console.log(`\nSin respuesta (${s.timeouts.length}): ${s.timeouts.join(', ')}`);

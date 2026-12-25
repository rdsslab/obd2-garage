/**
 * Laboratorio de capturas: convierte un bundle JSON (lo que el usuario envía)
 * en algo reproducible sin el vehículo.
 *
 *  - buildFixture(): fotogramas → respuestas para SimTransport.
 *  - replay():       reproduce la ECU y muestra qué decodifica hoy.
 *  - draft():        propone un perfil (y un catálogo publicable) a partir de
 *                    lo que respondió: protocolo, cabecera, sesiones y bloques.
 *
 * La calibración de offsets/escalas sigue siendo manual: el laboratorio dice
 * *dónde* mirar (bytes crudos por estado del motor), no adivina la fórmula.
 */
import { SimTransport } from '@obdii/core/sim-transport.js';
import { ELM327, Diagnostics, getProfile } from '@obdii/core';

const silentLogger = { debug() {}, info() {}, warn() {} };
const norm = (cmd) => String(cmd ?? '').toUpperCase().replace(/\s+/g, '');
const isAt = (cmd) => /^AT/i.test(String(cmd ?? '').trim());

/** ¿Esto parece un bundle de captura? */
export function isCaptureBundle(doc) {
    return !!doc && doc.type === 'obdii-capture' && Array.isArray(doc.frames);
}

/** Resumen legible de lo que trajo la captura. */
export function summarize(bundle) {
    if (!isCaptureBundle(bundle)) throw new Error('No es un bundle de captura (type !== "obdii-capture")');
    const frames = bundle.frames;
    const ok = frames.filter(f => f.status === 'ok');
    const byStatus = frames.reduce((a, f) => ({ ...a, [f.status]: (a[f.status] ?? 0) + 1 }), {});
    return {
        captureId: bundle.captureId,
        createdAt: bundle.createdAt,
        // Trazabilidad del refinamiento (null en bundles anteriores a esta función)
        lineage: bundle.lineage ?? null,
        app: bundle.app,
        device: bundle.device,
        profile: bundle.profile,
        vehicle: bundle.vehicle,
        redaction: bundle.redaction,
        truncated: bundle.limits?.truncated ?? false,
        frames: frames.length,
        byStatus,
        markers: bundle.summary?.markers ?? [],
        answered: [...new Set(ok.map(f => norm(f.cmd)))],
        refused: [...new Set(frames.filter(f => f.status === 'nrc').map(f => norm(f.cmd)))],
        timeouts: [...new Set(frames.filter(f => f.status === 'timeout').map(f => norm(f.cmd)))],
    };
}

/**
 * Convierte los fotogramas en un mapa de respuestas para SimTransport.
 *
 * Se descartan los comandos AT (el simulador ya los fabrica) y se usa la
 * respuesta *normalizada* cuando existe: SimTransport vuelve a encuadrarla con
 * ATH1, así que hay que darle el dato limpio, no el fotograma con cabeceras.
 *
 * @param {object} bundle
 * @param {object} [o]
 * @param {string} [o.marker] - quedarse solo con los fotogramas de ese estado
 * @returns {{responses: Object, distinct: Object, used: number, skippedAt: number}}
 */
export function buildFixture(bundle, { marker } = {}) {
    if (!isCaptureBundle(bundle)) throw new Error('No es un bundle de captura');
    const responses = {};
    const distinct = {};
    let used = 0;
    let skippedAt = 0;

    for (const f of bundle.frames) {
        if (marker && f.marker !== marker) continue;
        if (isAt(f.cmd)) { skippedAt++; continue; }
        if (f.status !== 'ok') continue;
        if (f.redacted) continue;   // anonimizado: no hay payload que reproducir
        const payload = f.data ?? f.rx;
        if (!payload || !String(payload).trim()) continue;
        const cmd = norm(f.cmd);
        (distinct[cmd] ||= new Set()).add(String(payload).trim());
        responses[cmd] = String(payload).trim();   // la última respuesta manda
        used++;
    }
    return {
        responses,
        distinct: Object.fromEntries(Object.entries(distinct).map(([k, v]) => [k, [...v]])),
        used,
        skippedAt,
    };
}

/**
 * Reproduce la ECU capturada y dice qué funciona hoy.
 *
 * @param {object} fixture - salida de buildFixture()
 * @param {object} [o]
 * @param {string|null} [o.profileKey] - perfil con el que inicializar (null = auto-detect)
 * @returns {Promise<{mode, protocol, dtcs, live, ecuInfo, errors}>}
 */
export async function replay(fixture, { profileKey = null } = {}) {
    const sim = new SimTransport({ responses: fixture.responses });
    const elm = new ELM327({ logger: silentLogger });
    elm.debug = false;
    const errors = [];
    const out = { mode: null, protocol: null, dtcs: null, live: null, ecuInfo: null, errors };
    try {
        await elm.connect(sim);
        const info = await elm.initialize(profileKey ? getProfile(profileKey) : null);
        out.mode = elm.mode;
        out.protocol = info.protocol ?? elm.protocol;
        const diag = new Diagnostics(elm);
        try { out.dtcs = await diag.readDtcs(); } catch (err) { errors.push(`dtcs: ${err.message}`); }
        try {
            const prep = await diag.prepareLive();
            out.live = prep ? await diag.sampleLive() : null;
            out.liveSource = prep?.source ?? null;
        } catch (err) { errors.push(`live: ${err.message}`); }
        try { out.ecuInfo = await diag.readEcuInfo(); } catch (err) { errors.push(`ecu-info: ${err.message}`); }
    } catch (err) {
        errors.push(err.message);
    } finally {
        try { await elm.disconnect(); } catch { /* ignore */ }
    }
    return out;
}

// ═══════════════════════════════════════════════════════════════
// Borrador de perfil a partir de lo que respondió la ECU
// ═══════════════════════════════════════════════════════════════

const ATSP_RE = /^ATSP([0-9A-F])$/i;
const SESSION_RE = /^10([0-9A-F]{2})$/i;
const BLOCK_RE = /^21([0-9A-F]{2})$/i;
const SH_RE = /^AT\s*SH\s+(.+)$/i;

/** Protocolo, cabecera, sesiones y bloques que se pueden deducir de la captura. */
export function inferConnection(bundle) {
    const frames = bundle.frames;
    const okPayload = (f) => String(f.data ?? f.rx ?? '').trim();

    let atsp = null;
    for (const f of frames) {
        const m = norm(f.cmd).match(ATSP_RE);
        if (m) atsp = m[1];
    }
    if (!atsp) atsp = bundle.device?.mode === 'kwp2000' ? '5' : '0';

    // Cabecera: la última "AT SH <hdr>" enviada antes de una sesión con respuesta.
    let header = null;
    for (const f of frames) {
        const m = String(f.cmd ?? '').trim().match(SH_RE);
        if (m) header = m[1].trim().toUpperCase();
    }

    // Sesiones: "10xx" cuya respuesta positiva empieza por 50.
    const sessions = [];
    for (const f of frames) {
        const m = norm(f.cmd).match(SESSION_RE);
        if (!m || f.status !== 'ok') continue;
        if (!/^50/.test(okPayload(f).replace(/\s/g, ''))) continue;
        const cmd = `10${m[1].toUpperCase()}`;
        if (!sessions.some(s => s.cmd === cmd)) sessions.push({ cmd, name: `Sesión 0x${m[1].toUpperCase()}` });
    }

    // Bloques de datos: "21xx" con respuesta ok (61 xx …).
    const blocks = [];
    for (const f of frames) {
        const m = norm(f.cmd).match(BLOCK_RE);
        if (!m || f.status !== 'ok') continue;
        const id = m[1].toUpperCase();
        if (!blocks.some(b => b.id === id)) blocks.push({ id, command: `21${id}` });
    }

    return { atsp, header, sessions, blocks };
}

/** Bytes crudos de cada bloque, agrupados por estado del motor (para calibrar). */
export function blockDumps(bundle) {
    const out = {};
    for (const f of bundle.frames) {
        const m = norm(f.cmd).match(BLOCK_RE);
        if (!m || f.status !== 'ok') continue;
        const id = m[1].toUpperCase();
        const payload = String(f.data ?? f.rx ?? '').trim();
        const bytes = (payload.match(/[0-9A-F]{2}/gi) || []).slice(2);   // sin "61 xx"
        if (!bytes.length) continue;
        (out[id] ||= {})[f.marker || '(sin estado)'] = bytes.join(' ');
    }
    return out;
}

/**
 * Propone un perfil y un catálogo publicable.
 *
 * El perfil JS lleva la conexión deducida y los bloques; los *campos* quedan
 * vacíos a propósito: la escala de cada byte se decide comparando los volcados
 * de `blockDumps()` con valores conocidos (así se calibró el SIM2K-33).
 *
 * @param {object} bundle
 * @param {object} [o]
 * @param {string} [o.key] - clave del perfil (por defecto, derivada del vehículo)
 * @returns {{profile: object, catalog: object, dumps: object}}
 */
export function draft(bundle, { key } = {}) {
    if (!isCaptureBundle(bundle)) throw new Error('No es un bundle de captura');
    const conn = inferConnection(bundle);
    const dumps = blockDumps(bundle);
    const v = bundle.vehicle ?? {};
    const brandModel = [v.brand, v.model].filter(Boolean).join(' ').trim();
    const slug = (s, fb) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) || fb;
    const profileKey = (key || `ECU_${slug(v.brand, 'X')}_${slug(v.model, 'X')}`).slice(0, 32);

    // Las claves de bloque van namespaces por perfil: dos ECUs distintas pueden
    // tener un "bloque 01" con otro layout, y KWP_DATA_BLOCKS es global.
    const blocks = {};
    for (const b of conn.blocks) {
        blocks[`${profileKey}_B${b.id}`] = {
            id: b.id,
            command: b.command,
            name: `Datos del bloque ${b.id}`,
            responsePrefix: 0x61,
            fields: [],   // se calibran a mano con los volcados de dumps
        };
    }

    const profile = {
        name: brandModel ? `ECU ${brandModel}` : 'ECU sin identificar',
        vehicle: [v.brand, v.model, v.year].filter(Boolean).join(' ') || 'Vehículo de la captura',
        description: `Borrador generado desde la captura ${bundle.captureId} — completar calibración`,
        extends: 'GENERAL',
        protocol: {
            atsp: conn.atsp,
            protocolName: bundle.device?.protocol || `ATSP${conn.atsp}`,
        },
        header: conn.header,
        sessions: conn.sessions,
        testerPresentInterval: conn.sessions.length ? 2000 : 0,
        dataBlocks: Object.keys(blocks),
        commands: ['GENERAL'],
        timing: { initTimeout: 8000, commandTimeout: 4000 },
        revision: 1,
    };

    const catalog = {
        type: 'obdii-ecu-catalog',
        version: 1,
        updatedAt: new Date().toISOString(),
        blocks,
        profiles: { [profileKey]: profile },
    };

    return { profile, catalog, dumps, key: profileKey };
}

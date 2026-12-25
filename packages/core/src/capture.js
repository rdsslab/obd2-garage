/**
 * Captura de diagnóstico en crudo.
 *
 * Sirve para el caso «conecto un vehículo de otra marca y no conecta, o lee
 * mal los datos»: se graba cada comando enviado al ELM327 y su respuesta en
 * bruto (incluidos los fracasos: NRC, NO DATA, timeouts — que también son
 * dato), se anotan estados del motor y todo se descarga como un JSON que el
 * usuario envía al desarrollador. Con eso la ECU se reproduce en el
 * laboratorio (SimTransport) y se crea o afina un perfil.
 *
 * Nada se sube a ningún servidor: el bundle viaja en las manos del usuario.
 * Por eso los límites son ajustados y la anonimización viene activada.
 */

import { OBD2_COMMANDS } from './obd2-commands.js';

/** Límites por defecto: esto es depuración, no grabación de viaje. */
export const CAPTURE_LIMITS = Object.freeze({
    maxFrames: 2000,
    maxMs: 5 * 60 * 1000,
});

/**
 * Comandos cuya respuesta puede llevar datos personales (VIN, número de
 * serie). Se anonimizan salvo que el usuario marque la casilla explícita.
 * Los números de pieza y las versiones (1A86, 1A91, 1A9B) NO son personales
 * y son justo lo que hace falta para identificar la ECU: no se tocan.
 */
const SENSITIVE_COMMANDS = new Set(['0902', '1A90', '1A8C', '1A87']);

/** ¿La respuesta de este comando puede identificar al usuario o al vehículo? */
export function isSensitiveCommand(cmd) {
    return SENSITIVE_COMMANDS.has(String(cmd ?? '').toUpperCase().replace(/\s/g, ''));
}

/** Sustituye el contenido sensible por su tamaño: estructura visible, datos no. */
function redactPayload(value) {
    const s = String(value ?? '').trim();
    if (!s) return s;
    const bytes = (s.match(/[0-9A-F]{2}/gi) || []).length;
    return bytes > 0 ? `<anonimizado:${bytes}B>` : '<anonimizado>';
}

/**
 * Estado de una respuesta: ok | nrc | no-data | timeout | error | empty.
 * Se clasifica con el texto *normalizado* (cabeceras KWP ya quitadas): en el
 * bruto con ATH1 el `7F` va dentro del fotograma y no se vería a simple vista.
 */
export function classifyFrame({ rx, timeout = false, error = null } = {}) {
    if (timeout) return 'timeout';
    if (error) return 'error';
    const s = String(rx ?? '').trim();
    if (!s) return 'empty';
    const up = s.toUpperCase();
    if (/NO DATA|UNABLE TO CONNECT|BUS INIT|STOPPING|ORDERING|ERROR/.test(up)) return 'error';
    // Respuesta negativa: alguna línea es "7F <cmd> <nrc>"
    if (up.split(/\n+/).some(line => /^7F[0-9A-F]{2}/.test(line.replace(/\s+/g, '')))) return 'nrc';
    return 'ok';
}

/**
 * Grabador de fotogramas. Un fotograma = un comando y su respuesta (el TX es
 * el propio comando). Se detiene solo al alcanzar los límites.
 *
 * `rx` se guarda tal cual llegó (con cabeceras KWP si ATH1 estaba activo):
 * es el dato con el que se calibra. El `status` se calcula con el texto
 * normalizado y se guarda aparte para que el resumen sea fiable.
 */
export class FrameRecorder {
    constructor({ maxFrames = CAPTURE_LIMITS.maxFrames, maxMs = CAPTURE_LIMITS.maxMs, onFrame = null } = {}) {
        this.maxFrames = maxFrames;
        this.maxMs = maxMs;
        this._onFrame = onFrame;
        this.frames = [];
        this.startedAt = null;
        this.stoppedAt = null;
        this.truncated = false;
        this.marker = null;
    }

    get active() {
        return this.startedAt != null && this.stoppedAt == null && !this.truncated;
    }

    get elapsedMs() {
        if (this.startedAt == null) return 0;
        return (this.stoppedAt ?? Date.now()) - this.startedAt;
    }

    start() {
        this.frames = [];
        this.startedAt = Date.now();
        this.stoppedAt = null;
        this.truncated = false;
        this.marker = null;
        return this;
    }

    stop() {
        if (this.startedAt != null && this.stoppedAt == null) this.stoppedAt = Date.now();
        return this;
    }

    /** Etiqueta el estado del motor («ralentí», «acelerón»…): queda en cada fotograma. */
    mark(label) {
        this.marker = label ? String(label).slice(0, 40) : null;
        return this.marker;
    }

    /**
     * @param {object} frame
     * @param {string} frame.cmd            comando enviado (TX)
     * @param {string} [frame.rx]           respuesta en bruto (antes de normalizar)
     * @param {string} [frame.data]         respuesta normalizada: se guarda solo cuando
     *                                      difiere del bruto (cabeceras KWP, líneas
     *                                      informativas) y se usa para clasificar
     * @param {number} [frame.ms]
     * @param {boolean} [frame.timeout]
     * @param {string|null} [frame.error]
     */
    record({ cmd, rx = '', data, ms = 0, timeout = false, error = null, mode = null, protocol = null }) {
        if (!this.active) return false;
        if (this.frames.length >= this.maxFrames || this.elapsedMs >= this.maxMs) {
            this.truncated = true;
            this.stoppedAt = Date.now();
            return false;
        }
        const raw = String(rx ?? '');
        const normalized = data === undefined ? raw : String(data);
        const entry = {
            seq: this.frames.length + 1,
            t: Date.now(),
            marker: this.marker,
            cmd: String(cmd ?? ''),
            rx: raw,
            // Solo cuando el stack cambió la respuesta: ver qué decodificó la app
            // frente a lo que dijo el bus es justo lo que se depura.
            ...(normalized !== raw ? { data: normalized } : {}),
            status: classifyFrame({ rx: normalized, timeout, error }),
            ms,
            ...(timeout ? { timeout: true } : {}),
            ...(error ? { error: String(error) } : {}),
            ...(mode ? { mode } : {}),
            ...(protocol ? { protocol } : {}),
        };
        this.frames.push(entry);
        try { this._onFrame?.(entry); } catch { /* el recorder nunca rompe el enlace */ }
        return true;
    }

    /** Recuento por estado y por comando, para el resumen del bundle. */
    summary() {
        const byStatus = { ok: 0, nrc: 0, 'no-data': 0, timeout: 0, error: 0, empty: 0 };
        const byCommand = new Map();
        const markers = [];
        for (const f of this.frames) {
            const status = f.status ?? classifyFrame(f);
            byStatus[status] = (byStatus[status] ?? 0) + 1;
            const cmd = String(f.cmd ?? '').toUpperCase().replace(/\s/g, '');
            const e = byCommand.get(cmd) ?? { cmd, sent: 0, ok: 0, nrc: 0, timeout: 0, error: 0 };
            e.sent++;
            if (status === 'ok') e.ok++;
            else if (status === 'nrc') e.nrc++;
            else if (status === 'timeout') e.timeout++;
            else if (status === 'error') e.error++;
            byCommand.set(cmd, e);
            if (f.marker && !markers.includes(f.marker)) markers.push(f.marker);
        }
        return {
            frames: this.frames.length,
            durationMs: this.elapsedMs,
            truncated: this.truncated,
            byStatus,
            byCommand: [...byCommand.values()].sort((a, b) => b.sent - a.sent),
            markers,
        };
    }
}

// ═══════════════════════════════════════════════════════════════
// Descubrimiento acotado: qué responde esta ECU
// ═══════════════════════════════════════════════════════════════

/** Solo lecturas: ningún comando de este plan escribe en la ECU. */
const ADAPTER_PROBES = ['ATRV', 'ATDP', 'ATI'];
const OBD2_PROBES = ['0100', '0101', '03', '0902'];
const KWP_SESSION_PROBES = ['1081', '1089'];
const KWP_ID_PROBES = ['1A81'];
const KWP_DTC_PROBES = ['1800FF00', '13FF', '17FF00'];
const KWP_DATA_PROBES = ['2101', '2102', '2103'];

/** Tope de PIDs extra a sondear tras el 0100 (bitmask de soporte). */
const MAX_PID_PROBES = 24;

/** Tiempo total máximo del descubrimiento: mejor acabar que colgarse. */
export const DISCOVERY_BUDGET_MS = 90_000;

/**
 * Sondea la ECU y devuelve el resultado de cada probe. Todo queda grabado en
 * el recorder que el ELM327 tenga enganchado (los fallos también).
 *
 * @param {import('./elm327.js').ELM327} elm
 * @param {object} [o]
 * @param {number} [o.budgetMs]
 * @param {number} [o.probeTimeoutMs]
 * @param {(p:{cmd:string,status:string,done:number,total:number}) => void} [o.onProgress]
 * @returns {Promise<{results:Array, exhausted:boolean, pids:string[]}>}
 */
export async function runDiscovery(elm, {
    budgetMs = DISCOVERY_BUDGET_MS,
    probeTimeoutMs = 1500,
    onProgress = null,
} = {}) {
    if (!elm?.connected) throw new Error('No hay conexión con el adaptador');
    const t0 = Date.now();
    const results = [];
    const seen = new Map();          // cmd normalizado -> { status, rx }
    let exhausted = false;

    const fixed = ADAPTER_PROBES.length + OBD2_PROBES.length + KWP_SESSION_PROBES.length
        + KWP_ID_PROBES.length + KWP_DTC_PROBES.length + KWP_DATA_PROBES.length;

    const send = async (cmd, timeout = probeTimeoutMs) => {
        if (Date.now() - t0 > budgetMs) { exhausted = true; return null; }
        const rx = await elm.sendRaw(cmd, timeout);
        const status = classifyFrame({ rx, timeout: rx === 'TIMEOUT' });
        const key = String(cmd).toUpperCase().replace(/\s/g, '');
        seen.set(key, { status, rx });
        results.push({ cmd, status });
        onProgress?.({ cmd, status, done: results.length, total: fixed + MAX_PID_PROBES });
        return rx;
    };

    for (const cmd of ADAPTER_PROBES) await send(cmd);
    for (const cmd of OBD2_PROBES) await send(cmd);

    // 0100 dice qué PIDs soporta: sondear solo los que la propia ECU declara.
    const pids = [];
    const mask = seen.get('0100');
    if (mask?.status === 'ok') {
        let supported = [];
        try { supported = OBD2_COMMANDS.SUPPORTED_PIDS_01_20.parse(mask.rx) || []; } catch { /* ilegible */ }
        for (const pid of supported) {
            if (pids.length >= MAX_PID_PROBES) break;
            if (Date.now() - t0 > budgetMs) { exhausted = true; break; }
            pids.push(pid);
            await send(`01${pid}`);
        }
    }

    for (const cmd of KWP_SESSION_PROBES) await send(cmd, 3000);
    for (const cmd of KWP_ID_PROBES) await send(cmd, 3000);
    for (const cmd of KWP_DTC_PROBES) await send(cmd);
    for (const cmd of KWP_DATA_PROBES) await send(cmd, 3000);

    return { results, exhausted, pids };
}

// ═══════════════════════════════════════════════════════════════
// Bundle: el documento que el usuario envía al desarrollador
// ═══════════════════════════════════════════════════════════════

/**
 * Construye el JSON de captura. `includeIdentifiers` desactiva la
 * anonimización del VIN y el número de serie (decisión explícita del usuario).
 *
 * @param {object} o
 * @param {FrameRecorder} o.recorder
 * @param {import('./elm327.js').ELM327|null} [o.elm]
 * @param {{key?:string,name?:string}|null} [o.profile]
 * @param {object|null} [o.dtcs]
 * @param {object|null} [o.ecuInfo]
 * @param {object} [o.vehicle] - marca/modelo/año/país/motor/notas (los rellena el usuario)
 * @param {boolean} [o.includeIdentifiers=false]
 * @param {{version?:string,platform?:string}} [o.app]
 * @param {object} [o.lineage] - trazabilidad del refinamiento: `{ lineage, attempt, supersedes }`.
 *   `lineage` agrupa las capturas del mismo vehículo, `attempt` es el intento
 *   (1 = primera) y `supersedes` el `captureId` anterior que mejora. Lo gestiona
 *   la capa de UI/servidor; el core solo lo registra.
 */
export function buildCaptureBundle({
    recorder, elm = null, profile = null, dtcs = null, ecuInfo = null,
    vehicle = {}, includeIdentifiers = false, app = {}, lineage = null,
} = {}) {
    if (!recorder) throw new Error('No hay nada que capturar');

    // Ojo con `data`: cuando ATH1 normalizó la respuesta, el payload también
    // queda ahí. Anonimizar solo `rx` dejaría el VIN/serie en el bundle.
    const redactFrame = (f) => (includeIdentifiers || !isSensitiveCommand(f.cmd)
        ? f
        : {
            ...f,
            rx: redactPayload(f.rx),
            ...(f.data !== undefined ? { data: redactPayload(f.data) } : {}),
            redacted: true,
        });

    const safeEcuInfo = ecuInfo && !includeIdentifiers
        ? Object.fromEntries(Object.entries(ecuInfo).map(([name, d]) => (
            isSensitiveCommand(`1A${d?.id ?? ''}`)
                ? [name, { ...d, text: redactPayload(d?.hex ?? ''), redacted: true }]
                : [name, d]
        )))
        : ecuInfo;

    const summary = recorder.summary();
    const captureId = `cap-${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 8)}`;
    return {
        type: 'obdii-capture',
        version: 1,
        createdAt: new Date().toISOString(),
        captureId,
        // Trazabilidad del refinamiento: agrupa las capturas del mismo vehículo
        // y enlaza con la anterior, para que el desarrollador vea la evolución.
        lineage: lineage ? {
            id: lineage.id ?? null,
            attempt: Number.isInteger(lineage.attempt) && lineage.attempt > 0 ? lineage.attempt : 1,
            supersedes: lineage.supersedes ?? null,
        } : null,
        app: { version: app.version ?? null, platform: app.platform ?? null },
        device: {
            adapter: elm?.version || null,
            protocol: elm?.protocol || null,
            mode: elm?.mode || null,
        },
        profile: profile ? { key: profile.key ?? null, name: profile.name ?? null } : null,
        vehicle: {
            brand: vehicle.brand ?? '',
            model: vehicle.model ?? '',
            year: vehicle.year ?? '',
            country: vehicle.country ?? '',
            engine: vehicle.engine ?? '',
            notes: vehicle.notes ?? '',
        },
        redaction: {
            identifiers: !!includeIdentifiers,
            note: includeIdentifiers
                ? 'El usuario autorizó incluir VIN y número de serie.'
                : 'VIN y número de serie anonimizados por defecto.',
        },
        limits: {
            maxFrames: recorder.maxFrames,
            maxMs: recorder.maxMs,
            truncated: summary.truncated,
        },
        summary,
        dtcs,
        ecuInfo: safeEcuInfo,
        frames: recorder.frames.map(redactFrame),
    };
}

/** Identificador nuevo para una serie de capturas (refinamientos de un vehículo). */
export function newLineageId() {
    return `lin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Clave de almacenamiento de la trazabilidad (inyectable por plataforma). */
export const LINEAGE_STORE_KEY = 'obd.captureLineage.v1';

/**
 * Clave estable de vehículo para enlazar capturas sucesivas del mismo auto.
 * Sin datos de vehículo no se puede distinguir uno de otro: se agrupa bajo
 * `desconocido` en vez de inventar una identidad.
 */
export function vehicleKey(vehicle = {}) {
    const parts = [vehicle.brand, vehicle.model, vehicle.year, vehicle.country, vehicle.engine]
        .map(v => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' '))
        .filter(Boolean);
    return parts.join('|') || 'desconocido';
}

/**
 * Almacén de trazabilidad con almacenamiento inyectable (localStorage en la
 * PWA, disco en el servidor). Guarda por vehículo el último intento
 * `{ id, attempt, captureId }` para que la siguiente captura pueda enlazar su
 * `supersedes`. Se descarta cualquier fallo de almacenamiento: la captura no
 * debe depender de que el navegador permita escribir.
 *
 * @param {{getItem:(k:string)=>string|null, setItem:(k:string,v:string)=>void}|null} storage
 * @param {number} [max] - vehículos recordados (se descartan los más viejos)
 */
export function createLineageStore(storage, { max = 24 } = {}) {
    const read = () => {
        try {
            const v = JSON.parse(storage?.getItem?.(LINEAGE_STORE_KEY) ?? 'null');
            return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
        } catch { return {}; }
    };
    const write = (map) => {
        try {
            const entries = Object.entries(map)
                .sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0))
                .slice(0, max);
            storage?.setItem?.(LINEAGE_STORE_KEY, JSON.stringify(Object.fromEntries(entries)));
        } catch { /* almacenamiento bloqueado: se sigue capturando sin trazabilidad */ }
    };
    return {
        /** Último intento conocido de ese vehículo, o null. */
        get(vehicle) {
            const entry = read()[vehicleKey(vehicle)];
            return entry && typeof entry === 'object' ? entry : null;
        },
        /** Guarda el intento recién generado (tras conocer su captureId). */
        remember(vehicle, { id, attempt, captureId }) {
            if (!id || !captureId) return;
            const map = read();
            map[vehicleKey(vehicle)] = { id, attempt, captureId, at: Date.now() };
            write(map);
        },
    };
}

/**
 * Datos de trazabilidad para una nueva captura a partir del estado guardado de
 * ese vehículo (`{ id, attempt, captureId }`, o `null` si es la primera).
 *
 * La misma `id` agrupa todos los intentos; `attempt` va subiendo y `supersedes`
 * apunta a la captura anterior, así el desarrollador ve qué mejora cada archivo.
 * Qué persiste ese estado es de la capa de UI/servidor (localStorage o disco);
 * aquí solo hay lógica pura.
 *
 * @param {{id?:string, attempt?:number, captureId?:string}|null} [previous]
 */
export function nextCaptureLineage(previous = null) {
    return {
        id: previous?.id || newLineageId(),
        attempt: (previous?.attempt ?? 0) + 1,
        supersedes: previous?.captureId ?? null,
    };
}

/** Nombre de archivo seguro para el bundle (solo se sustituyen los `:`). */
export function captureFileName(bundle) {
    const stamp = String(bundle?.createdAt ?? new Date().toISOString()).replace(/:/g, '-');
    const id = String(bundle?.captureId ?? 'capture').replace(/[^a-zA-Z0-9_-]/g, '_');
    return `obdii-capture-${stamp}-${id}.json`;
}

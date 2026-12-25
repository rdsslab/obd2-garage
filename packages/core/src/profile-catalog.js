/**
 * Catálogo de perfiles publicable.
 *
 * Un perfil calibrado se puede publicar como JSON (sin código) y la PWA lo
 * descarga al arrancar, con el catálogo incluido en la app como respaldo. Así
 * el desarrollador crea o mejora un perfil a partir de una captura y el
 * usuario puede volver a intentarlo sin tener que actualizar la aplicación.
 *
 * Reglas de seguridad:
 *  - El JSON solo lleva datos: nada de funciones, por lo que un catálogo
 *    remoto no puede ejecutar código.
 *  - Todo se valida contra un esquema estricto; lo inválido se rechaza y se
 *    reporta, nunca se ejecuta a medias.
 *  - Los perfiles incluidos en la app ganan a los remotos salvo que el remoto
 *    traiga una `revision` mayor (así se refinan sin pisar por error).
 */

/** Lecturas por tamaño/orden de byte. `bytes` son los datos del bloque (sin "61 xx"). */
const READERS = {
    u8: (b, i) => (i < b.length ? b[i] : null),
    le16: (b, i) => (i + 1 < b.length ? b[i] | (b[i + 1] << 8) : null),
    be16: (b, i) => (i + 1 < b.length ? (b[i] << 8) | b[i + 1] : null),
};

const KEY_RE = /^[A-Z][A-Z0-9_]{0,39}$/;
const CMD_RE = /^[0-9A-Fa-f]{2,8}$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max;
const clampNum = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null);

/**
 * Compila un campo declarativo a `{ name, unit, confirmed, decode }`.
 * Los campos de la app ya llevan `decode` (fórmulas a medida) y se dejan
 * intactos; los del catálogo se construyen con una escala lineal.
 */
function compileField(field) {
    if (!isObj(field)) return null;
    if (typeof field.decode === 'function') return field;
    const name = isStr(field.name, 80) ? field.name : null;
    const byte = Number.isInteger(field.byte) ? field.byte : null;
    const type = typeof field.type === 'string' ? field.type : 'le16';
    if (!name || byte === null || byte < 0 || byte > 4095 || !READERS[type]) return null;
    const scale = clampNum(field.scale ?? 1, -1e6, 1e6) ?? 1;
    const offset = clampNum(field.offset ?? 0, -1e6, 1e6) ?? 0;
    const round = clampNum(field.round ?? null, 0, 6);
    const read = READERS[type];
    return {
        name,
        unit: isStr(field.unit, 20) ? field.unit : '',
        confirmed: !!field.confirmed,
        ...(isStr(field.note, 200) ? { note: field.note } : {}),
        decode: (bytes) => {
            const raw = read(bytes, byte);
            if (raw === null) return null;
            let out = raw * scale + offset;
            if (round !== null) { const p = 10 ** round; out = Math.round(out * p) / p; }
            return out;
        },
    };
}

/** Valida y compila un bloque de datos declarativo. */
function compileBlock(key, block) {
    if (!isObj(block)) return null;
    const id = isStr(block.id, 2) ? block.id.toUpperCase() : null;
    const command = isStr(block.command, 8) ? block.command.toUpperCase() : null;
    if (!id || !CMD_RE.test(id) || !command || !CMD_RE.test(command)) return null;
    if (!Array.isArray(block.fields) || block.fields.length > 200) return null;
    const fields = block.fields.map(compileField).filter(Boolean);
    if (fields.length !== block.fields.length) return null;   // algún campo es inválido
    return {
        id,
        command,
        name: isStr(block.name, 80) ? block.name : `Block ${id}`,
        responsePrefix: Number.isInteger(block.responsePrefix) ? block.responsePrefix : 0x61,
        ...(Number.isInteger(block.length) && block.length > 0 && block.length <= 4096 ? { length: block.length } : {}),
        fields,
    };
}

/** Valida un perfil del catálogo (sin compilar: los bloques van aparte). */
function validateProfile(key, profile, knownBlocks) {
    if (!KEY_RE.test(key) || !isObj(profile)) return null;
    if (!isStr(profile.name, 120) || !isStr(profile.vehicle, 120) || !isStr(profile.description, 240)) return null;
    // ATSP admite un dígito hexadecimal (0-9, A-F): '0' auto, '5' KWP fast init…
    if (!isObj(profile.protocol) || !/^[0-9A-F]$/i.test(String(profile.protocol.atsp ?? '')) || !isStr(profile.protocol.protocolName, 120)) return null;

    const out = {
        name: profile.name,
        vehicle: profile.vehicle,
        description: profile.description,
        protocol: { atsp: profile.protocol.atsp, protocolName: profile.protocol.protocolName },
        header: profile.header === null || profile.header === undefined ? null : (isStr(profile.header, 20) ? profile.header.toUpperCase() : null),
        sessions: Array.isArray(profile.sessions) ? profile.sessions.slice(0, 8)
            .filter(s => isObj(s) && isStr(s.cmd, 8) && CMD_RE.test(s.cmd) && isStr(s.name, 60))
            .map(s => ({ cmd: s.cmd.toUpperCase(), name: s.name })) : [],
        testerPresentInterval: clampNum(profile.testerPresentInterval ?? 0, 0, 60000) ?? 0,
        dataBlocks: Array.isArray(profile.dataBlocks) ? [...new Set(profile.dataBlocks.filter(k => isStr(k, 40) && knownBlocks.has(k)))] : [],
        commands: Array.isArray(profile.commands) && profile.commands.length
            ? profile.commands.filter(c => isStr(c, 40)).slice(0, 12)
            : ['GENERAL'],
        timing: {
            initTimeout: clampNum(profile.timing?.initTimeout ?? 8000, 500, 60000) ?? 8000,
            commandTimeout: clampNum(profile.timing?.commandTimeout ?? 4000, 500, 60000) ?? 4000,
        },
        revision: clampNum(profile.revision ?? 1, 1, 999) ?? 1,
    };
    if (isStr(profile.extends, 40)) out.extends = profile.extends;
    if (Array.isArray(profile.partNumbers)) {
        out.partNumbers = profile.partNumbers.filter(p => isStr(p, 40)).slice(0, 12);
    }
    return out;
}

/**
 * Valida un documento de catálogo completo.
 * @param {unknown} doc
 * @returns {{ok: true, blocks: object, profiles: object, updatedAt?: string} | {ok: false, error: string}}
 */
export function parseCatalog(doc) {
    if (!isObj(doc)) return { ok: false, error: 'El catálogo no es un objeto JSON' };
    if (doc.type !== 'obdii-ecu-catalog') return { ok: false, error: `Tipo de catálogo desconocido: ${doc.type}` };
    if (doc.version !== 1) return { ok: false, error: `Versión de catálogo no soportada: ${doc.version}` };
    if (!isObj(doc.profiles) || !isObj(doc.blocks)) return { ok: false, error: 'Faltan "profiles" o "blocks"' };

    const blocks = {};
    for (const [key, block] of Object.entries(doc.blocks)) {
        if (!KEY_RE.test(key)) return { ok: false, error: `Clave de bloque inválida: ${key}` };
        const compiled = compileBlock(key, block);
        if (!compiled) return { ok: false, error: `Bloque inválido: ${key}` };
        blocks[key] = compiled;
    }

    const profiles = {};
    for (const [key, profile] of Object.entries(doc.profiles)) {
        const validated = validateProfile(key, profile, new Set(Object.keys(blocks)));
        if (!validated) return { ok: false, error: `Perfil inválido: ${key}` };
        profiles[key] = validated;
    }
    if (Object.keys(profiles).length === 0) return { ok: false, error: 'El catálogo no trae perfiles' };

    return { ok: true, blocks, profiles, ...(isStr(doc.updatedAt, 40) ? { updatedAt: doc.updatedAt } : {}) };
}

/**
 * Registra bloques y perfiles remotos en los catálogos de la app.
 * Mutación consciente y acotada: es la única forma de que un perfil publicado
 * sea usable por getProfile()/listProfiles() sin recompilar la app.
 *
 * @param {object} o
 * @param {object} o.blocks - bloques ya compilados (parseCatalog)
 * @param {object} o.profiles - perfiles ya validados (parseCatalog)
 * @param {object} o.existing - { ECU_PROFILES, KWP_DATA_BLOCKS } a mutar
 * @param {(msg: string) => void} [o.onSkip]
 * @returns {{added: string[], updated: string[], skipped: string[]}}
 */
export function registerCatalog({ blocks, profiles, existing, onSkip = () => {} }) {
    const { ECU_PROFILES, KWP_DATA_BLOCKS } = existing;
    const added = [];
    const updated = [];
    const skipped = [];
    // Un `extends` puede apuntar a un perfil de la app o a otro del mismo
    // catálogo (se resuelve en uso, no al registrar), así que la validación es
    // sobre el conjunto completo, no sobre lo registrado hasta el momento.
    const availableProfiles = new Set([...Object.keys(ECU_PROFILES), ...Object.keys(profiles)]);
    const rejectedBlocks = new Set();

    for (const [key, block] of Object.entries(blocks)) {
        const current = KWP_DATA_BLOCKS[key];
        // Un bloque ya registrado no se pisa: el contenido de la app está revisado
        // y dos ECUs distintas pueden usar la misma clave con otro layout.
        if (current && JSON.stringify(stripDecode(current)) !== JSON.stringify(stripDecode(block))) {
            onSkip(`Bloque ${key} ya existe con otro contenido; se conserva el instalado`);
            rejectedBlocks.add(key);
            skipped.push(key);
            continue;
        }
        KWP_DATA_BLOCKS[key] = block;
    }

    for (const [key, profile] of Object.entries(profiles)) {
        const current = ECU_PROFILES[key];
        if (current) {
            const currentRev = current.revision ?? 1;
            if (profile.revision <= currentRev) {
                onSkip(`Perfil ${key} r${profile.revision} no supera al instalado r${currentRev}`);
                skipped.push(key);
                continue;
            }
        }
        // `extends` se resuelve en un solo paso: si apunta a un perfil que no
        // existe (ni en la app ni en el catálogo), el perfil no serviría.
        if (profile.extends && !availableProfiles.has(profile.extends)) {
            onSkip(`Perfil ${key}: extiende de un perfil inexistente (${profile.extends})`);
            skipped.push(key);
            continue;
        }
        // Un bloque rechazado apunta a OTRO layout: mejor quedarse sin bloque
        // (sin datos en vivo) que decodificar con la fórmula de otra ECU.
        const dataBlocks = (profile.dataBlocks ?? []).filter(b => !rejectedBlocks.has(b));
        const entry = { ...profile, dataBlocks };
        if (current) { ECU_PROFILES[key] = entry; updated.push(key); }
        else { ECU_PROFILES[key] = entry; added.push(key); }
    }
    return { added, updated, skipped };
}

/** Quita las funciones (decode) para poder comparar bloques por contenido. */
function stripDecode(block) {
    return { ...block, fields: block.fields.map(({ decode, ...rest }) => rest) };
}

/**
 * Plantilla de un catálogo publicable a partir de un perfil ya registrado.
 * Los campos con `decode` a medida no se pueden serializar: se exportan como
 * datos crudos del bloque para que el desarrollador los recalcifique.
 */
export function catalogTemplate(blocks = {}, profiles = {}) {
    return {
        type: 'obdii-ecu-catalog',
        version: 1,
        updatedAt: new Date().toISOString(),
        blocks,
        profiles,
    };
}

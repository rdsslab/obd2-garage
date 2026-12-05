/**
 * Generador de códigos QR sin dependencias (docs §7.6: el QR de emparejamiento
 * se genera en el navegador del taller, sin servicios externos).
 *
 * Alcance deliberado: modo byte, corrección de errores L y versiones 1–5
 * (todas de UN bloque Reed-Solomon en L). Sobra para una URL de emparejamiento
 * (~80–100 caracteres) y mantiene el código auditable.
 */

// ------------------------------------------------------------------ GF(256)

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        EXP[i] = x;
        LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/** Coeficientes del polinomio generador de Reed-Solomon de grado `degree`. */
function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
        const next = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= gfMul(poly[j], EXP[i]);
            next[j + 1] ^= poly[j];
        }
        poly = next;
    }
    return poly;
}

/** Codewords de corrección de errores para los bytes de datos. */
function rsComputeEcc(data, degree) {
    const gen = rsGenerator(degree);
    const buf = [...data, ...new Array(degree).fill(0)];
    for (let i = 0; i < data.length; i++) {
        const factor = buf[i];
        if (factor === 0) continue;
        for (let j = 1; j < gen.length; j++) {
            buf[i + j] ^= gfMul(gen[j], factor);
        }
    }
    return buf.slice(data.length);
}

// ------------------------------------------------------- tablas (EC nivel L)

const DATA_CODEWORDS = [19, 34, 55, 80, 108];   // versiones 1..5, un bloque en L
const ECC_CODEWORDS = [7, 10, 15, 20, 26];
const ALIGN_CENTERS = [null, [6, 18], [6, 22], [6, 26], [6, 30]];

export const QR_MAX_BYTES = 106; // capacidad en versión 5-L

const capacityBytes = (version) => DATA_CODEWORDS[version - 1] - 2; // cabecera 4+8 bits

function versionFor(byteLength) {
    for (let v = 1; v <= 5; v++) {
        if (byteLength <= capacityBytes(v)) return v;
    }
    return -1;
}

// ------------------------------------------------------------------ dibujo

const makeGrid = (size, fill = false) =>
    Array.from({ length: size }, () => new Array(size).fill(fill));

/** Patrón de búsqueda 7×7 con su separador claro de 1 módulo. */
function drawFinder(modules, isFn, cx, cy) {
    const size = modules.length;
    for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || x >= size || y < 0 || y >= size) continue;
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            modules[y][x] = dist !== 2 && dist !== 4;
            isFn[y][x] = true;
        }
    }
}

function drawAlignment(modules, isFn, cx, cy) {
    for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
            modules[cy + dy][cx + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
            isFn[cy + dy][cx + dx] = true;
        }
    }
}

function drawFunctionPatterns(modules, isFn, version) {
    const size = modules.length;
    drawFinder(modules, isFn, 3, 3);
    drawFinder(modules, isFn, size - 4, 3);
    drawFinder(modules, isFn, 3, size - 4);
    const centers = version >= 2 ? ALIGN_CENTERS[version - 1] : [];
    for (const cy of centers) {
        for (const cx of centers) {
            const overlapsFinder = (cx < 9 && cy < 9) || (cx > size - 10 && cy < 9) || (cx < 9 && cy > size - 10);
            if (!overlapsFinder) drawAlignment(modules, isFn, cx, cy);
        }
    }
    for (let i = 8; i < size - 8; i++) {
        modules[6][i] = i % 2 === 0;
        modules[i][6] = i % 2 === 0;
        isFn[6][i] = true;
        isFn[i][6] = true;
    }
    // Zonas de formato (se rellenan al final) + módulo oscuro permanente.
    for (let i = 0; i < 9; i++) {
        if (i !== 6) { isFn[8][i] = true; isFn[i][8] = true; }
    }
    for (let i = 0; i < 8; i++) {
        isFn[8][size - 1 - i] = true;
        isFn[size - 1 - i][8] = true;
    }
    modules[size - 8][8] = true;
}

/** Escribe los 15 bits de formato en las dos copias. */
function drawFormat(modules, mask) {
    const size = modules.length;
    const data = (0b01 << 3) | mask; // nivel de corrección L
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9 & 1) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i) => ((bits >> i) & 1) === 1;

    // Copia alrededor del buscador superior-izquierdo.
    for (let i = 0; i <= 5; i++) modules[i][8] = bit(i);
    modules[7][8] = bit(6);
    modules[8][8] = bit(7);
    modules[8][7] = bit(8);
    for (let i = 9; i < 15; i++) modules[8][14 - i] = bit(i);

    // Copia junto a los otros dos buscadores (layout alternado).
    for (let i = 0; i <= 7; i++) modules[8][size - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = bit(i);
    modules[size - 8][8] = true;
}

function maskBit(mask, y, x) {
    switch (mask) {
        case 0: return (y + x) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (y + x) % 3 === 0;
        case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
        case 5: return ((y * x) % 2) + ((y * x) % 3) === 0;
        case 6: return (((y * x) % 2) + ((y * x) % 3)) % 2 === 0;
        default: return (((y + x) % 2) + ((y * x) % 3)) % 2 === 0;
    }
}

/** Coloca los bits de datos en zigzag sobre los módulos que no son de función. */
function drawData(modules, isFn, allBits, mask) {
    const size = modules.length;
    let k = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
            for (let j = 0; j < 2; j++) {
                const x = right - j;
                const upward = ((right + 1) & 2) === 0;
                const y = upward ? size - 1 - vert : vert;
                if (isFn[y][x]) continue;
                const dark = k < allBits.length && allBits[k];
                k += 1;
                modules[y][x] = dark !== maskBit(mask, y, x);
            }
        }
    }
}

// ------------------------------------------------------------- penalización

function penalty(modules) {
    const size = modules.length;
    let score = 0;

    // Regla 1: carreras de ≥5 módulos iguales (filas y columnas).
    const runs = (get) => {
        for (let i = 0; i < size; i++) {
            let runColor = get(i, 0);
            let runLen = 1;
            for (let j = 1; j < size; j++) {
                const color = get(i, j);
                if (color === runColor) {
                    runLen += 1;
                    if (runLen === 5) score += 3;
                    else if (runLen > 5) score += 1;
                } else {
                    runColor = color;
                    runLen = 1;
                }
            }
        }
    };
    runs((i, j) => modules[i][j]);
    runs((i, j) => modules[j][i]);

    // Regla 2: bloques 2×2 del mismo color.
    for (let y = 0; y < size - 1; y++) {
        for (let x = 0; x < size - 1; x++) {
            const c = modules[y][x];
            if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
        }
    }

    // Regla 3: patrón 1:1:3:1:1 con cuatro claros a un lado (buscador falso).
    const PATTERN = [true, false, true, true, true, false, true, false, false, false, false];
    const scan = (get) => {
        for (let i = 0; i < size; i++) {
            for (let j = 0; j + PATTERN.length <= size; j++) {
                let ok = true;
                for (let k = 0; k < PATTERN.length; k++) {
                    if (get(i, j + k) !== PATTERN[k]) { ok = false; break; }
                }
                if (ok) score += 40;
            }
        }
    };
    scan((i, j) => modules[i][j]);
    scan((i, j) => modules[j][i]);

    // Regla 4: desviación de la proporción de módulos oscuros.
    let dark = 0;
    for (const row of modules) for (const cell of row) if (cell) dark += 1;
    score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;

    return score;
}

// ------------------------------------------------------------------ API

const pushBits = (arr, value, count) => {
    for (let i = count - 1; i >= 0; i--) arr.push(((value >> i) & 1) === 1);
};

/**
 * Devuelve `{ matrix, version, size, mask }` para un texto (bytes UTF-8).
 * `mask` fija la máscara (0–7) para pruebas; por defecto se elige la de
 * menor penalización según las reglas del estándar.
 */
export function qrMatrix(text, { mask = null } = {}) {
    if (typeof text !== 'string') throw new Error('El contenido del QR debe ser texto');
    const bytes = [...new TextEncoder().encode(text)];
    const version = versionFor(bytes.length);
    if (version === -1) {
        throw new Error(`El texto excede la capacidad del QR (máximo ${QR_MAX_BYTES} bytes)`);
    }

    // Segmento de datos: modo byte (0100) + longitud (8 bits) + bytes.
    const dataBits = [];
    pushBits(dataBits, 0b0100, 4);
    pushBits(dataBits, bytes.length, 8);
    for (const b of bytes) pushBits(dataBits, b, 8);

    // Terminador, relleno a byte y bytes de relleno 0xEC/0x11.
    const dataCodewords = DATA_CODEWORDS[version - 1];
    const totalBits = dataCodewords * 8;
    pushBits(dataBits, 0, Math.min(4, totalBits - dataBits.length));
    while (dataBits.length % 8 !== 0) dataBits.push(false);
    const dataBytes = [];
    for (let i = 0; i < dataBits.length; i += 8) {
        let b = 0;
        for (let j = 0; j < 8; j++) b = (b << 1) | (dataBits[i + j] ? 1 : 0);
        dataBytes.push(b);
    }
    for (let i = 0; dataBytes.length < dataCodewords; i++) {
        dataBytes.push(i % 2 === 0 ? 0xEC : 0x11);
    }

    const ecc = rsComputeEcc(dataBytes, ECC_CODEWORDS[version - 1]);
    const allBits = [];
    for (const cw of [...dataBytes, ...ecc]) pushBits(allBits, cw, 8);

    const size = version * 4 + 17;
    const build = (candidate) => {
        const modules = makeGrid(size);
        const isFn = makeGrid(size);
        drawFunctionPatterns(modules, isFn, version);
        drawData(modules, isFn, allBits, candidate);
        drawFormat(modules, candidate);
        return modules;
    };

    if (mask !== null) {
        if (!Number.isInteger(mask) || mask < 0 || mask > 7) throw new Error('Máscara inválida (0–7)');
        return { matrix: build(mask), version, size, mask };
    }
    let best = null;
    let bestMask = 0;
    let bestScore = Infinity;
    for (let candidate = 0; candidate < 8; candidate++) {
        const modules = build(candidate);
        const score = penalty(modules);
        if (score < bestScore) {
            best = modules;
            bestMask = candidate;
            bestScore = score;
        }
    }
    return { matrix: best, version, size, mask: bestMask };
}

/** Renderiza el QR como SVG (string) listo para incrustar en el DOM. */
export function qrSvg(text, { scale = 4, border = 2, className = 'qr' } = {}) {
    const { matrix, size } = qrMatrix(text);
    const dim = (size + border * 2) * scale;
    const parts = [];
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            if (matrix[y][x]) {
                parts.push(`M${(x + border) * scale},${(y + border) * scale}h${scale}v${scale}h-${scale}z`);
            }
        }
    }
    return `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" `
        + `width="${dim}" height="${dim}" role="img" aria-label="QR">`
        + `<rect width="${dim}" height="${dim}" fill="#fff"/>`
        + `<path d="${parts.join('')}" fill="#111"/>`
        + `</svg>`;
}

/**
 * Política de bloques de grabación.
 *
 * Una grabación larga se corta sola cada 10 minutos o 2.000 muestras (lo que
 * ocurra primero) para que el CSV y la sincronización no crezcan sin límite.
 * El usuario puede detenerla cuando quiera; los bloques quedan enlazados por
 * el vehículo y por `continuedFrom`.
 */
export const DEFAULT_BLOCK_LIMITS = Object.freeze({
    maxMs: 10 * 60 * 1000,
    maxSamples: 2000,
    minMs: 5 * 60 * 1000,
});

/** ¿Toca cerrar el bloque actual y abrir uno nuevo? */
export function shouldRotate({
    startedAt, samples = 0, now = Date.now(),
    maxMs = DEFAULT_BLOCK_LIMITS.maxMs,
    maxSamples = DEFAULT_BLOCK_LIMITS.maxSamples,
} = {}) {
    const start = Number(startedAt);
    if (!Number.isFinite(start) || start <= 0) return false;
    if (Number(samples) >= maxSamples) return true;
    return now - start >= maxMs;
}

/** Motivo de la rotación, útil para el registro/telemetría. */
export function rotationReason(options = {}) {
    if (!shouldRotate(options)) return null;
    return Number(options.samples || 0) >= (options.maxSamples ?? DEFAULT_BLOCK_LIMITS.maxSamples)
        ? 'samples' : 'time';
}

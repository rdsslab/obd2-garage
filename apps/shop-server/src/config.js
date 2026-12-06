/**
 * Configuración por variables de entorno (nada de secretos en el repo).
 *
 * SQLite queda para desarrollo y autoalojamiento; el SaaS en producción usa
 * PostgreSQL (docs/ARQUITECTURA_SAAS.md §11.1).
 */

const bool = (value, fallback) => {
    if (value === undefined || value === null || value === '') return fallback;
    return !['0', 'false', 'no', 'off'].includes(String(value).trim().toLowerCase());
};

const int = (value, fallback) => {
    const n = Number.parseInt(value ?? '', 10);
    return Number.isFinite(n) ? n : fallback;
};

const list = (value) => String(value ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

export function loadConfig(env = process.env) {
    const isProd = env.NODE_ENV === 'production';
    const jwtKey = env.JWT_KEY || (isProd ? null : '');
    const config = {
        env: isProd ? 'production' : 'development',
        host: env.HOST || '127.0.0.1',
        port: int(env.PORT, 8787),
        dbFile: env.DB_FILE || ':memory:',
        schemaVersion: int(env.SCHEMA_VERSION, 1),
        // En producción un JWT_KEY débil o ausente debe frenar el arranque.
        jwtKey: jwtKey && jwtKey.length >= 16 ? jwtKey : null,
        jwtTtlSeconds: int(env.JWT_TTL_SECONDS, 12 * 3600),
        allowRegistration: bool(env.ALLOW_REGISTRATION, !isProd),
        corsOrigins: list(env.CORS_ORIGINS),
        // 8 MB: una foto de 5 MB viaja como base64 (~6,7 MB) dentro del JSON.
        maxBodyBytes: int(env.MAX_BODY_BYTES, 8 * 1024 * 1024),
        loginAttemptsPerMinute: int(env.LOGIN_ATTEMPTS_PER_MINUTE, 20),
        pairingAttemptsPerMinute: int(env.PAIRING_ATTEMPTS_PER_MINUTE, 30),
        purgeBatchSize: int(env.PURGE_BATCH_SIZE, 1000),
        // SMTP global (fallback si el taller no configura sus AppVars)
        smtp: env.SMTP_HOST && env.SMTP_PORT ? {
            host: env.SMTP_HOST,
            port: int(env.SMTP_PORT, 587),
            secure: bool(env.SMTP_SECURE, false),
            user: env.SMTP_USER ?? '',
            pass: env.SMTP_PASS ?? '',
            from: env.SMTP_FROM ?? `OBD2 Garage <noreply@${env.SMTP_HOST}>`,
        } : null,
        // URL base para enlaces en correos (producción: dominio real)
        appBaseUrl: env.APP_BASE_URL ?? null,
        // Stripe (opcional)
        stripe: env.STRIPE_SECRET_KEY ? {
            secretKey: env.STRIPE_SECRET_KEY,
            webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? null,
        } : null,
    };

    if (isProd && !config.jwtKey) {
        throw new Error('JWT_KEY debe definirse (≥ 16 caracteres) en producción');
    }
    return config;
}

/** Clave de firma: la de entorno o una efímera para desarrollo. */
export function resolveJwtKey(config, cryptoLike = globalThis.crypto) {
    if (config.jwtKey) return config.jwtKey;
    let hex = '';
    while (hex.length < 64) {
        const bytes = new Uint8Array(16);
        cryptoLike.getRandomValues(bytes);
        hex += Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
    return hex.slice(0, 64);
}

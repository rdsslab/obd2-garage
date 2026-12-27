/**
 * Lectura de AppVars. OpenFusionAPI expone cada variable por su nombre exacto
 * (normalmente con prefijo `$_VAR_`) y también agrupada en `$_APP_VARS_`.
 * Aceptamos ambas formas para que el mismo bundle sirva en local y en la
 * plataforma.
 */
export function appVar(vars, name) {
    if (!vars) return undefined;
    const bare = String(name).replace(/^\$_VAR_/, '');
    return vars[name] ?? vars[`$_VAR_${bare}`] ?? vars[bare];
}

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
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Configuración de la app de dominio a partir de las AppVars de Garage.
 *
 * Mantiene los nombres históricos del servidor autoalojado (`ALLOW_REGISTRATION`,
 * `CORS_ORIGINS`, `MAX_BODY_BYTES`, SMTP/Stripe…) para que la UI y los tests
 * no cambien de contrato.
 */
export function garageConfig(vars) {
    const ttl = Number(appVar(vars, 'GARAGE_JWT_TTL'));
    const smtpHost = appVar(vars, 'GARAGE_SMTP_HOST');
    const smtpPort = appVar(vars, 'GARAGE_SMTP_PORT');
    const stripeKey = appVar(vars, 'GARAGE_STRIPE_SECRET_KEY');
    return {
        dbUrl: appVar(vars, 'GARAGE_DB_URL') ?? null,
        jwtKey: appVar(vars, 'GARAGE_JWT_KEY') ?? null,
        jwtTtlSeconds: Number.isFinite(ttl) && ttl > 0 ? ttl : 12 * 3600,
        jobToken: appVar(vars, 'GARAGE_JOB_TOKEN') ?? null,
        build: appVar(vars, 'GARAGE_BUILD') ?? '0.0.0',
        personalPwaUrl: appVar(vars, 'GARAGE_PERSONAL_PWA_URL') ?? null,
        // Configuración de la app (antes variables de entorno del servidor).
        env: appVar(vars, 'GARAGE_ENV') ?? 'production',
        allowRegistration: bool(appVar(vars, 'GARAGE_ALLOW_REGISTRATION'), false),
        corsOrigins: list(appVar(vars, 'GARAGE_CORS_ORIGINS')),
        maxBodyBytes: int(appVar(vars, 'GARAGE_MAX_BODY_BYTES'), 8 * 1024 * 1024),
        loginAttemptsPerMinute: int(appVar(vars, 'GARAGE_LOGIN_ATTEMPTS_PER_MINUTE'), 20),
        pairingAttemptsPerMinute: int(appVar(vars, 'GARAGE_PAIRING_ATTEMPTS_PER_MINUTE'), 30),
        purgeBatchSize: int(appVar(vars, 'GARAGE_PURGE_BATCH_SIZE'), 1000),
        appBaseUrl: appVar(vars, 'GARAGE_APP_BASE_URL') ?? null,
        smtp: smtpHost && smtpPort ? {
            host: String(smtpHost),
            port: int(smtpPort, 587),
            secure: bool(appVar(vars, 'GARAGE_SMTP_SECURE'), false),
            user: appVar(vars, 'GARAGE_SMTP_USER') ?? '',
            pass: appVar(vars, 'GARAGE_SMTP_PASS') ?? '',
            from: appVar(vars, 'GARAGE_SMTP_FROM') ?? `OBD2 Garage <noreply@${smtpHost}>`,
        } : null,
        stripe: stripeKey ? {
            secretKey: String(stripeKey),
            webhookSecret: appVar(vars, 'GARAGE_STRIPE_WEBHOOK_SECRET') ?? null,
        } : null,
    };
}

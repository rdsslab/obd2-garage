#!/bin/sh
# Arranque del stack Garage:
#   1. lanza en segundo plano el bootstrap (espera a que la plataforma responda);
#   2. exec del comando indicado de inmediato (por defecto `node server/index.js`);
#   3. en segundo plano, si GARAGE_BOOTSTRAP=1, regenera el backup de la app con
#      las AppVars del entorno y lo restaura (idempotente) + db/init (+ seed demo).
set -eu

: "${PORT:=3000}"
: "${HOST:=0.0.0.0}"
BASE_URL="${GARAGE_BASE_URL:-http://127.0.0.1:${PORT}}"

log() {
    echo "[garage] $*"
}

wait_for_api() {
    attempt=1
    while [ "$attempt" -le 90 ]; do
        if node -e "fetch('${BASE_URL}/api/obd2-garage/health/prd').then((r) => process.exit(r.status < 502 ? 0 : 1)).catch(() => process.exit(1))" >/dev/null 2>&1; then
            return 0
        fi
        attempt=$((attempt + 1))
        sleep 2
    done
    return 1
}

bootstrap() {
    log "generando el backup de la app con las AppVars del entorno…"
    node apps/obd2-garage/src/build.mjs --out /tmp/garage-dist

    log "restaurando la app y aplicando migraciones…"
    SEED_FLAG=""
    if [ "${GARAGE_SEED_DEMO:-false}" = "true" ]; then
        SEED_FLAG="--seed"
    fi

    node apps/obd2-garage/src/install.mjs \
        --base "$BASE_URL" \
        --backup /tmp/garage-dist/garage.app.json \
        $SEED_FLAG

    log "bootstrap completado"
}

if [ "${GARAGE_BOOTSTRAP:-0}" = "1" ]; then
    (
        if wait_for_api; then
            bootstrap || log "AVISO: el bootstrap falló; revisa los logs de arriba"
        else
            log "AVISO: la plataforma no respondió a tiempo; se omite el bootstrap"
        fi
    ) &
fi

exec "$@"

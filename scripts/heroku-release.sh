#!/usr/bin/env bash
# Release de Heroku: regenera el backup de la app con las config vars del
# dyno (GARAGE_DB_URL, GARAGE_JWT_KEY, …) y lo restaura de forma idempotente.
#
# Se invoca desde `heroku.yml` (sección `release`).
set -euo pipefail

BASE="${GARAGE_BASE_URL:-https://${HEROKU_APP_NAME}.herokuapp.com}"
BACKUP="${GARAGE_APP_BACKUP:-/tmp/garage.app.json}"

echo "[release] esperando a la plataforma en ${BASE}…"
for _ in $(seq 1 60); do
    if node -e "fetch('${BASE}/api/obd2-garage/health/prd').then((r) => process.exit(r.status < 502 ? 0 : 1)).catch(() => process.exit(1))"; then
        break
    fi
    sleep 2
done

echo "[release] generando el backup con las AppVars del entorno…"
node apps/obd2-garage/src/build.mjs --out /tmp/garage-dist
BACKUP=/tmp/garage-dist/garage.app.json

SEED_FLAG=""
if [ "${GARAGE_SEED_DEMO:-false}" = "true" ]; then
    SEED_FLAG="--seed"
fi

echo "[release] restaurando app + db/init…"
node apps/obd2-garage/src/install.mjs \
    --base "$BASE" \
    --backup "$BACKUP" \
    $SEED_FLAG

echo "[release] listo"

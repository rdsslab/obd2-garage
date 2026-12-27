# =============================================================================
# OBD2 Garage · stack integrado (OpenFusionAPI + PWA de taller en Svelte)
#
# Etapas:
#   platform-builder  clona rdsslab/OpenFusionAPI SIN ref fijada (siempre la
#                     última disponible) y compila su SvelteKit estático (www/)
#   app-builder       compila la PWA (apps/garage-admin) y empaqueta los
#                     endpoints de Garage (dist/garage.app.json)
#   runtime           Node 22 + Chromium; sirve runtime /api, GUI admin
#                     /openfusionapi/, PWA /garage-admin/ y landing /
#
# Uso local:
#   docker compose up --build
# =============================================================================
ARG NODE_IMAGE=node:22-bookworm-slim

# ---------------------------------------------------------------- plataforma
FROM ${NODE_IMAGE} AS platform-builder

ARG BUILD_NODE_OPTIONS=--max-old-space-size=6144
ENV NODE_OPTIONS=${BUILD_NODE_OPTIONS} \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /build

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates git build-essential python3 chromium fonts-liberation \
    && apt-get autoremove -y && apt-get clean && rm -rf /var/lib/apt/lists/*

# Clon SIN pinnear: la última versión disponible de la rama por defecto.
RUN git clone --depth 1 https://github.com/rdsslab/OpenFusionAPI.git .

# Igual que el Dockerfile upstream: instala dev y florece las dependencias git.
RUN npm install --include=dev --no-audit --no-fund \
    && (npm rebuild sqlite3 --build-from-source || true) \
    && npm update --no-audit --no-fund

RUN npm run build

# ---------------------------------------------------------------- app (PWA + endpoints)
FROM ${NODE_IMAGE} AS app-builder

ARG BUILD_NODE_OPTIONS=--max-old-space-size=4096
ENV NODE_OPTIONS=${BUILD_NODE_OPTIONS}

WORKDIR /repo

# `@rdsslab/svelte-components` se instala desde GitHub: hace falta git.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git     && apt-get autoremove -y && apt-get clean && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY apps/garage-admin/package.json ./apps/garage-admin/
COPY apps/obd2-garage/package.json ./apps/obd2-garage/
COPY apps/pwa/package.json ./apps/pwa/
COPY apps/cli/package.json ./apps/cli/
COPY apps/server/package.json ./apps/server/
COPY packages/core/package.json ./packages/core/
COPY packages/ui/package.json ./packages/ui/
COPY packages/web-serial/package.json ./packages/web-serial/
COPY packages/serial-node/package.json ./packages/serial-node/
COPY packages/shop-core/package.json ./packages/shop-core/
COPY packages/garage-core/package.json ./packages/garage-core/

RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

COPY . .

# PWA de taller (SvelteKit estático -> apps/garage-admin/build)
RUN npm run build --workspace @obd2/garage-admin

# Endpoints de Garage (backup de app para OpenFusionAPI). Los valores son
# marcadores: el despliegue los regenera con sus propias AppVars en el arranque.
RUN GARAGE_DB_URL='postgres://garage:garage@127.0.0.1:5432/garage' \
    GARAGE_JWT_KEY='reemplazar-en-el-entorno' \
    GARAGE_JOB_TOKEN='reemplazar-en-el-entorno' \
    GARAGE_BUILD=1.0.0 \
    node apps/obd2-garage/src/build.mjs --out /repo/apps/obd2-garage/dist

# ---------------------------------------------------------------- runtime
FROM ${NODE_IMAGE} AS runtime

ARG RUNTIME_NODE_OPTIONS=--max-old-space-size=4096
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    NODE_OPTIONS=${RUNTIME_NODE_OPTIONS} \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates chromium ffmpeg fonts-liberation \
        libasound2 libatk-bridge2.0-0 libatk1.0-0 libcairo2 libdrm2 libgbm1 \
        libglib2.0-0 libgtk-3-0 libnspr4 libnss3 libpango-1.0-0 libpangocairo-1.0-0 \
        libx11-6 libx11-xcb1 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 \
        libxkbcommon0 libxrandr2 xdg-utils \
    && apt-get autoremove -y && apt-get clean && rm -rf /var/lib/apt/lists/*

# Plataforma compilada (server, www, node_modules de producción)
COPY --from=platform-builder /build/package.json ./package.json
COPY --from=platform-builder /build/package-lock.json ./package-lock.json
COPY --from=platform-builder /build/process.yml ./process.yml
COPY --from=platform-builder /build/server ./server
COPY --from=platform-builder /build/src ./src
COPY --from=platform-builder /build/static ./static
COPY --from=platform-builder /build/www ./www
COPY --from=platform-builder /build/node_modules ./node_modules

# Overlay estático: PWA de taller + landing de Garage
COPY --from=app-builder /repo/apps/garage-admin/build ./www/garage-admin
COPY docker/www/index.html ./www/index.html
COPY docker/www/platform-landing.html ./www/openfusionapi-landing.html

# Instalador y generadores de la app de Garage
COPY --from=app-builder /repo/apps/obd2-garage ./apps/obd2-garage
COPY --from=app-builder /repo/packages ./packages
# esbuild (con su binario) y los symlinks de los workspaces (@obd2/*)
COPY --from=app-builder /repo/node_modules/esbuild ./node_modules/esbuild
COPY --from=app-builder /repo/node_modules/@esbuild ./node_modules/@esbuild
COPY --from=app-builder /repo/node_modules/@obd2 ./node_modules/@obd2
COPY --from=app-builder /repo/scripts/heroku-release.sh ./scripts/heroku-release.sh
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh

RUN chmod +x /usr/local/bin/entrypoint.sh ./scripts/heroku-release.sh \
    && addgroup --gid 1001 appgroup \
    && adduser --uid 1001 --ingroup appgroup --disabled-password appuser \
    && chown -R appuser:appgroup /app

USER appuser
EXPOSE 3000

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "server/index.js"]

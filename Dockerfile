# Dockerfile para OBD2 Garage Shop Server
# Uso:
#   docker build -t obd2-garage .
#   docker run -p 8787:8787 --env-file .env -v $(pwd)/data:/app/data obd2-garage

# ---- Base: Node.js 22 (LTS) Alpine ----
FROM node:22-alpine AS base

# Instalar dependencias del sistema (sqlite3 nativo no necesita build tools en Node 22+)
RUN apk add --no-cache \
    dumb-init \
    tzdata \
    && ln -sf /usr/share/zoneinfo/UTC /etc/localtime

WORKDIR /app

# ---- Dependencias ----
FROM base AS deps

# Copiar package.json y lockfile
COPY package.json package-lock.json ./
COPY apps/shop-server/package.json ./apps/shop-server/
COPY packages/shop-core/package.json ./packages/shop-core/
COPY packages/ui/package.json ./packages/ui/
COPY packages/core/package.json ./packages/core/

# Instalar dependencias (incluyendo workspaces)
RUN npm ci --workspaces --if-present --omit=dev

# ---- Build ----
FROM base AS build

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Build de la PWA (genera apps/pwa/dist)
RUN npm run pwa:build

# ---- Runtime ----
FROM base AS runtime

# Usuario no-root para seguridad
RUN addgroup -g 1000 -S appgroup && \
    adduser -u 1000 -S appuser -G appgroup

WORKDIR /app

# Copiar dependencias y código
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/apps/shop-server ./apps/shop-server
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/pwa/dist ./apps/pwa/dist

# Directorio de datos (volumen persistente)
RUN mkdir -p /app/data && chown -R appuser:appgroup /app/data

# Cambiar a usuario no-root
USER appuser

# Puerto expuesto
EXPOSE 8787

# Variables de entorno por defecto
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787
ENV DB_FILE=/app/data/shop.sqlite3
ENV ALLOW_REGISTRATION=false

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://localhost:8787/api/obd2-garage/health').then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1))"

# Usar dumb-init para manejo correcto de señales
ENTRYPOINT ["dumb-init", "--"]

# Comando por defecto
CMD ["node", "apps/shop-server/src/index.js"]
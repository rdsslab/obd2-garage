# Runbooks de Operación - OBD2 Garage

> **Versión:** 2.0 | **Última actualización:** 2026-12-26
> **Audiencia:** DevOps, SRE, Administradores de taller
> **Stack:** OpenFusionAPI (runtime + GUI admin) + app `obd2-garage` (endpoints
> nativos) + PWA de taller en `/garage-admin/`. Dos PostgreSQL: plataforma y
> taller.

---

## 1. Arquitectura de despliegue

```
┌──────────────────────────────────────────────────────────────────┐
│                            INTERNET                              │
└───────────────────────────┬──────────────────────────────────────┘
                            │
               ┌────────────▼────────────┐
               │  Heroku Router / LB     │
               └────────────┬────────────┘
                            │
        ┌───────────────────┼───────────────────┐
        ▼                   ▼                   ▼
┌───────────────┐  ┌────────────────┐  ┌────────────────────┐
│  Web Dyno     │  │  PostgreSQL    │  │  PostgreSQL        │
│  Node 22      │  │  plataforma    │  │  taller (Garage)   │
│  $PORT        │  │  (DATABASE)    │  │  (GARAGE_DATABASE) │
│  /api /www    │  │                │  │                    │
└───────────────┘  └────────────────┘  └────────────────────┘
        │
        ├── /                      landing
        ├── /garage-admin/         PWA del taller (Svelte)
        ├── /openfusionapi/        consola de administración
        └── /api/obd2-garage/…/prd endpoints + MCP
```

Un solo dyno sirve API, estáticos y (si se activa) las tareas interval de la
plataforma. No hay worker separado: los jobs son `IntervalTask` de OpenFusionAPI.

---

## 2. Variables de entorno críticas

| Variable | Descripción | Obligatoria | Donde configurar |
|----------|-------------|-------------|------------------|
| `PUBLIC_API_SERVER_HOST` | URL pública del runtime | ✅ | Config Vars / compose |
| `JWT_KEY` | Firma de la plataforma (≥ 16 chars) | ✅ | Config Vars / compose |
| `DATABASE_URL` | PostgreSQL de la plataforma | ✅ | addon `DATABASE` |
| `OFAPI_ADMIN_USER` / `OFAPI_ADMIN_PASSWORD` | Admin sembrado (aprovisionamiento) | ✅ | Config Vars / compose |
| `GARAGE_DB_URL` | PostgreSQL **exclusivo** del taller | ✅ | addon `GARAGE_DATABASE` |
| `GARAGE_JWT_KEY` | Firma de los tokens de sesión de Garage | ✅ | Config Vars / compose |
| `GARAGE_JOB_TOKEN` | Protege `db/init`, seed y tareas | ✅ | Config Vars / compose |
| `GARAGE_ALLOW_REGISTRATION` | `true`/`false` (registro público) | ✅ | Config Vars / compose |
| `GARAGE_CORS_ORIGINS` | Orígenes CORS adicionales | ⚠️ | Config Vars / compose |
| `GARAGE_APP_BASE_URL` | URL pública (enlaces en correos) | ⚠️ | Config Vars / compose |
| `GARAGE_SEED_DEMO` | `true` crea datos demo en el release | ⚠️ | Config Vars / compose |
| `GARAGE_SMTP_*` | Correo de notificaciones | ⚠️ Opcional | Config Vars / compose |
| `MAX_FILE_SIZE_UPLOAD` | Límite de carga en MB (adjuntos) | ⚠️ | Config Vars / compose |

El manifiesto completo (con generadores y descripciones) está en `app.json`.

> **Stripe:** el sandbox de OpenFusionAPI no expone el módulo `stripe`, así que
> `POST /billing/checkout` responde `501 STRIPE_UNAVAILABLE`. Planes y
> suscripción funcionan en modo local (cambio manual por admin).

---

## 3. Despliegue

### 3.1 Local con Docker (pruebas)

```bash
cp .env.example .env          # ajusta secretos
docker compose up --build     # plataforma + 2 Postgres + PWA + instalador
docker compose logs -f app
```

El entrypoint (`docker/entrypoint.sh`), con `GARAGE_BOOTSTRAP=1`:
1. espera a que la plataforma responda;
2. regenera el backup con las AppVars del entorno
   (`node apps/obd2-garage/src/build.mjs`);
3. lo restaura (`POST /api/system/app/backup/prd`) y aplica `db/init`
   (`node apps/obd2-garage/src/install.mjs`, con `--seed` si
   `GARAGE_SEED_DEMO=true`).

Verificación:

```bash
curl -s http://localhost:8787/api/obd2-garage/health/prd
# {"ok":true,"service":"obd2-garage","schema":9,"database":"ok",...}
open http://localhost:8787/garage-admin/
```

Reinicio limpio (borra volúmenes y vuelve a sembrar):

```bash
docker compose down -v && docker compose up --build
```

### 3.2 Heroku (producción)

```bash
heroku create mi-taller --stack container
heroku addons:create heroku-postgresql:essential-0 --as DATABASE
heroku addons:create heroku-postgresql:essential-0 --as GARAGE_DATABASE

# Config vars (app.json las declara; GARAGE_DB_URL se copia del addon)
heroku config:set \
  PUBLIC_API_SERVER_HOST="https://mi-taller.herokuapp.com" \
  JWT_KEY="$(openssl rand -hex 32)" \
  OFAPI_ADMIN_USER="admin" \
  OFAPI_ADMIN_PASSWORD="$(openssl rand -base64 24)" \
  OFAPI_SEED_ACCOUNTS="admin" \
  GARAGE_DB_URL="$(heroku config:get GARAGE_DATABASE_URL -a mi-taller)" \
  GARAGE_JWT_KEY="$(openssl rand -hex 32)" \
  GARAGE_JOB_TOKEN="$(openssl rand -hex 24)" \
  GARAGE_ALLOW_REGISTRATION="false" \
  GARAGE_CORS_ORIGINS="https://mi-taller.herokuapp.com" \
  GARAGE_APP_BASE_URL="https://mi-taller.herokuapp.com" \
  GARAGE_SEED_DEMO="false" \
  -a mi-taller

git push heroku main
```

El `release` (`scripts/heroku-release.sh`) regenera el backup con esas config
vars, lo restaura y ejecuta `db/init`. Es idempotente: puedes relanzarlo con
`heroku run bash scripts/heroku-release.sh -a mi-taller`.

### 3.3 Verificación post-deploy

```bash
BASE=https://mi-taller.herokuapp.com

curl -s "$BASE/api/obd2-garage/health/prd"
# {"ok":true,"schema":9,"database":"ok","build":"1.0.0"}

# Seed demo solo en entornos de prueba (requiere el job token)
curl -s -X POST "$BASE/api/obd2-garage/seed/demo/prd" \
  -H "content-type: application/json" \
  -H "x-garage-job-token: $GARAGE_JOB_TOKEN" \
  -d '{}'

# Consola de administración y PWA
open "$BASE/openfusionapi/"
open "$BASE/garage-admin/"
```

---

## 4. Tareas programadas

Las tareas son `IntervalTask` de OpenFusionAPI (se crean y gestionan desde la
consola `/openfusionapi/`, app `system` → interval tasks). Las de Garage
(`notification-dispatch`, `maintenance-reminders`, `purge`) se protegen con
`X-Garage-Job-Token`.

```bash
# Lanzar una tarea ahora (desde la consola o la API de la plataforma)
# Ver logs del scheduler:
heroku logs --tail -a mi-taller | grep -i interval
```

---

## 5. Backups

### 5.1 Heroku Postgres (automático)

- `essential-0`: backups diarios, retención 7 días.
- Restaurar: `heroku pg:backups:restore 'DATABASE_URL' '<backup_id>' -a mi-taller`
- Idem para el addon del taller (`GARAGE_DATABASE_URL`).

### 5.2 Manuales

```bash
./scripts/backup.sh heroku            # pg_dump de las dos bases
./scripts/backup.sh heroku --encrypt  # requiere GPG_RECIPIENT
```

### 5.3 La app (endpoints + AppVars)

El backup de la app es un JSON versionable (`apps/obd2-garage/dist/garage.app.json`,
generado; no se commitea). Restaurarlo es idempotente por `idapp`/`resource`:

```bash
node apps/obd2-garage/src/install.mjs --base "$BASE" --backup ruta.json
```

---

## 6. Monitoreo y alertas

### 6.1 Health checks

```bash
curl -s "$BASE/api/obd2-garage/health/prd"
# {"ok":true,"service":"obd2-garage","schema":9,"database":"ok","build":"1.0.0"}

# Con la base sin configurar responde database:"not_configured" (no 500).
```

### 6.2 Script de monitoreo

```bash
./scripts/monitor.sh check            # exit 0 = OK
./scripts/monitor.sh check --json     # para Datadog/Prometheus/Grafana
./scripts/monitor.sh alerts --json    # exit 1 si hay alertas
```

Ajusta `MONITOR_BASE_URL` (por defecto la URL local) y, si quieres métricas de
negocio, `MONITOR_ADMIN_TOKEN` + `MONITOR_ADMIN_ORG`.

### 6.3 Métricas clave

| Métrica | Warning | Crítico | Acción |
|---------|---------|---------|--------|
| Latencia p95 `/health` | > 200 ms | > 500 ms | Revisar DB / escalar |
| Latencia p95 `/vehicles/list` | > 300 ms | > 800 ms | Índices / caché |
| Error rate 5xx | > 1 % | > 5 % | Revisar logs / rollback |
| Cola de notificaciones `failed` | > 0 | > 10 | Revisar SMTP / reintentar |
| Conexiones Postgres del taller | > 80 % del max | > 90 % | Revisar pool / escalar |
| Memoria RSS del dyno | > 80 % | > 90 % | Reiniciar dyno |

### 6.4 Logs

```bash
heroku logs --tail -a mi-taller
docker compose logs -f app
```

Los errores de Garage incluyen `trace_id` en la respuesta; la plataforma
guarda el histórico de peticiones en `/openfusionapi/` (logs).

---

## 7. Incidentes frecuentes

| Síntoma | Causa probable | Acción |
|---------|----------------|--------|
| `503 Missing required environment variable(s)` | Falta `PUBLIC_API_SERVER_HOST` o `JWT_KEY` | Configurar y reiniciar |
| `403 GARAGE_AUTH_REQUIRED` en la PWA | Token caducado o `X-Garage-Token` ausente | Volver a iniciar sesión |
| `400 GARAGE_ORG_REQUIRED` | Usuario con varias organizaciones y sin `X-Org-Id` | Seleccionar org en la PWA |
| `500` con `Falta la AppVar GARAGE_DB_URL` | Build sin AppVars | Regenerar el backup en el entorno |
| `501 STRIPE_UNAVAILABLE` | Stripe no disponible en el sandbox | Usar cambio de plan manual |
| La PWA no se actualiza | Service worker con caché vieja | `docker compose down -v` o recarga forzada |

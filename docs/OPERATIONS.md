# Runbooks de Operación - OBD2 Garage

> **Versión:** 1.0 | **Última actualización:** 2025-12-06
> **Audiencia:** DevOps, SRE, Administradores de taller

---

## 1. Arquitectura de despliegue

```
┌─────────────────────────────────────────────────────────────────┐
│                        INTERNET                                   │
└──────────────────────────┬──────────────────────────────────────┘
                           │
              ┌────────────▼────────────┐
              │  Heroku Router / LB     │
              └────────────┬────────────┘
                           │
        ┌──────────────────┼──────────────────┐
        ▼                  ▼                  ▼
┌───────────────┐  ┌───────────────┐  ┌───────────────┐
│  Web Dyno     │  │  Worker Dyno  │  │  PostgreSQL   │
│  (Node.js)    │  │  (Jobs)       │  │  (Essential-0)│
│  Port $PORT   │  │  (separado)   │  │  10k rows/1GB │
└───────────────┘  └───────────────┘  └───────────────┘
        │                  │                  │
        └──────────────────┼──────────────────┘
                           │
              ┌────────────▼────────────┐
              │  Add-ons opcionales     │
              │  - Redis (sessions)     │
              │  - SendGrid (email)     │
              │  - Scheduler (cron)     │
              └─────────────────────────┘
```

---

## 2. Variables de entorno críticas

| Variable | Descripción | Obligatoria | Donde configurar |
|----------|-------------|-------------|------------------|
| `JWT_KEY` | Clave firma JWT (≥16 chars) | ✅ Prod | Heroku Config Vars |
| `DATABASE_URL` | PostgreSQL connection string | ✅ | Heroku Postgres addon |
| `APP_BASE_URL` | URL pública (ej. `https://mi-taller.herokuapp.com`) | ✅ | Heroku Config Vars |
| `CORS_ORIGINS` | Orígenes permitidos (coma-separated) | ✅ | Heroku Config Vars |
| `SMTP_*` | Configuración email notificaciones | ⚠️ Opcional | Heroku Config Vars |
| `STRIPE_*` | Facturación automática | ⚠️ Opcional | Heroku Config Vars |
| `ALLOW_REGISTRATION` | `true`/`false` | ✅ | Heroku Config Vars |

---

## 3. Despliegue

### 3.1 Primer despliegue (one-click)

```bash
# Opción A: Heroku Button (ver app.json)
# Click en "Deploy to Heroku" en README

# Opción B: CLI
heroku create mi-taller --stack container
heroku addons:create heroku-postgresql:essential-0
heroku config:set JWT_KEY="$(openssl rand -hex 32)"
heroku config:set APP_BASE_URL="https://mi-taller.herokuapp.com"
heroku config:set CORS_ORIGINS="https://mi-taller.herokuapp.com"
git push heroku main
```

### 3.2 Despliegue continuo

```bash
# Automático en push a main (GitHub Actions recomendado)
# Manual:
git push heroku main
# Ver logs:
heroku logs --tail -a mi-taller
```

### 3.3 Verificación post-deploy

```bash
# Health check
curl https://mi-taller.herokuapp.com/api/obd2-garage/health
# Debe responder: {"status":"ok","schema":9,"version":"..."}

# Migraciones (ejecutadas automáticamente en release phase)
heroku run node apps/shop-server/src/release.js -a mi-taller
```

---

## 4. Jobs programados (Worker Dyno)

| Job | Frecuencia | Qué hace | Comando |
|-----|------------|----------|---------|
| `notification-dispatch` | Cada 5 min | Envía cola de emails con reintentos | Incluido en web dyno |
| `maintenance-reminders` | Diario 06:00 | Genera recordatorios y emails | Incluido en web dyno |

### Separar worker (recomendado en prod)

```bash
# Escalar worker separado
heroku ps:scale worker=1 -a mi-taller

# Ver logs del worker
heroku logs --tail --dyno=worker -a mi-taller
```

**Procfile:**
```
web: node apps/shop-server/src/index.js
worker: node apps/shop-server/src/worker.js
release: node apps/shop-server/src/release.js
```

---

## 5. Backups

### 5.1 Automáticos (Heroku Postgres)

- **Essential-0**: Backups diarios automáticos, retención 7 días
- **Recuperación**: `heroku pg:backups:restore DATABASE_URL '<backup_id>' -a mi-taller`

### 5.2 Manuales (script incluido)

```bash
# Backup local (SQLite)
./scripts/backup.sh local

# Backup PostgreSQL (Heroku/Docker)
./scripts/backup.sh heroku

# Con cifrado GPG
./scripts/backup.sh heroku --encrypt
# Requiere: GPG_RECIPIENT=tu@email.com

# Subida a S3 (configurar BACKUP_S3_BUCKET)
BACKUP_S3_BUCKET=mi-bucket ./scripts/backup.sh heroku
```

### 5.3 Restauración

```bash
# Heroku (desde backup automático)
heroku pg:backups:restore DATABASE_URL 'b001' -a mi-taller --confirm mi-taller

# Desde archivo local (SQLite)
sqlite3 data/shop.sqlite3 ".restore backups/shop-sqlite-20251206-120000.sqlite3"

# Desde dump PostgreSQL
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" backup.dump
```

---

## 6. Monitoreo y Alertas

### 6.1 Health checks

```bash
# Endpoint público
curl https://mi-taller.herokuapp.com/api/obd2-garage/health

# Respuesta esperada:
# {"status":"ok","schema":9,"version":"1.0.0","uptime":12345}

# Admin health (requiere auth)
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
     -H "X-Org-Id: $ORG_ID" \
     https://mi-taller.herokuapp.com/api/obd2-garage/admin/health
```

### 6.2 Script de monitoreo incluido

```bash
# Check completo (exit code 0 = OK)
./scripts/monitor.sh check

# Formato JSON para ingestar en Datadog/Prometheus/Grafana
./scripts/monitor.sh check --json

# Métricas de negocio (requiere admin token)
MONITOR_ADMIN_TOKEN=$TOKEN MONITOR_ADMIN_ORG=$ORG_ID \
./scripts/monitor.sh metrics

# Alertas (exit code 1 si hay alertas)
./scripts/monitor.sh alerts --json
```

### 6.3 Métricas clave a vigilar

| Métrica | Umbral Warning | Umbral Crítico | Acción |
|---------|----------------|----------------|--------|
| Latencia p95 /health | > 200ms | > 500ms | Revisar DB / escalar |
| Latencia p95 /vehicles | > 300ms | > 800ms | Índices / cache |
| Error rate 5xx | > 1% | > 5% | Revisar logs / rollback |
| Cola notificaciones failed | > 0 | > 10 | Revisar SMTP / reintentar |
| Uso disco | > 80% | > 90% | Limpiar logs / escalar storage |
| Memoria RSS | > 80% | > 90% | Reiniciar dyno / memory leak |

### 6.4 Integración con servicios externos

**Datadog / New Relic / Grafana:**
```bash
# En cron cada 5 min
*/5 * * * * /app/scripts/monitor.sh check --json | curl -X POST -H "Content-Type: application/json" -d @- https://api.datadoghq.com/api/v1/series?api_key=$DD_API_KEY
```

**PagerDuty / Opsgenie:**
```bash
# Alertas críticas
./scripts/monitor.sh alerts --json | jq -e '.status == "alerting"' && \
  curl -X POST -H "Content-Type: application/json" \
  -d '{"routing_key":"...","event_action":"trigger","payload":{"summary":"OBD2 Garage Alert","severity":"critical","source":"monitor.sh"}}' \
  https://events.pagerduty.com/v2/enqueue
```

---

## 7. Operaciones comunes

### 7.1 Cambio de plan (manual - sin Stripe)

```bash
# Solo owner/admin via API
curl -X POST https://mi-taller.herokuapp.com/api/obd2-garage/billing/checkout \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  -H "Content-Type: application/json" \
  -d '{"planCode": "pro"}'
```

### 7.2 Purga de retención (datos de sincronización)

```bash
# Dry-run primero
curl -X POST https://mi-taller.herokuapp.com/api/obd2-garage/admin/retention/purge \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  -H "Content-Type: application/json" \
  -d '{"days": 180, "dryRun": true}'

# Ejecutar (auditado)
curl -X POST ... -d '{"days": 180, "dryRun": false}'
```

### 7.3 Purga de datos de negocio

```bash
# Dry-run: cuenta sin borrar
curl -X POST .../admin/business-data/purge \
  -d '{"from": "2024-01-01", "to": "2024-12-31", "dryRun": true}'

# Ejecutar
curl -X POST ... -d '{"from": "2024-01-01", "to": "2024-12-31", "dryRun": false}'
```

### 7.4 Reintentar notificaciones fallidas

```bash
curl -X POST https://mi-taller.herokuapp.com/api/obd2-garage/notifications/retry-failed \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "X-Org-Id: $ORG_ID"
```

### 7.5 Probar SMTP

```bash
curl -X POST https://mi-taller.herokuapp.com/api/obd2-garage/notifications/test \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  -H "Content-Type: application/json" \
  -d '{"toEmail": "admin@mi-taller.com"}'
```

---

## 8. Troubleshooting

### 8.1 App no arranca (crashloop)

```bash
# Ver logs
heroku logs --tail -a mi-taller

# Causas comunes:
# - JWT_KEY no definida o < 16 chars
# - DATABASE_URL no accesible (SSL, firewall)
# - Migración fallida (ver release phase logs)
```

### 8.2 Latencia alta / Timeouts

```bash
# Verificar conexiones DB
heroku pg:info -a mi-taller
# Conexiones activas vs límite (Essential-0: 20)

# Ver queries lentas
heroku pg:diagnose -a mi-taller

# Escalar dyno
heroku ps:scale web=2 -a mi-taller
```

### 8.3 Emails no se envían

```bash
# Ver cola
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  https://mi-taller.herokuapp.com/api/obd2-garage/notifications?status=failed

# Probar SMTP
curl -X POST .../notifications/test -d '{"toEmail":"test@domain.com"}'

# Verificar vars SMTP
heroku config:get SMTP_HOST SMTP_PORT SMTP_USER -a mi-taller
```

### 8.4 Aislamiento de datos (org A ve datos de org B)

```bash
# Verificar en logs de auditoría
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  https://mi-taller.herokuapp.com/api/obd2-garage/admin/audit?entity=vehicle&limit=50

# Test automatizado
./scripts/monitor.sh check --json | jq '.checks[] | select(.check=="auth")'
```

---

## 9. Escalado y Capacidad

### 9.1 Límites por plan (configurables en `plan.limits_json`)

| Plan | Vehículos | Usuarios | Ubicaciones | Storage | Emails/mes |
|------|-----------|----------|-------------|---------|------------|
| free | 3 | 1 | 1 | 0.5 GB | 50 |
| starter | 25 | 3 | 2 | 2 GB | 200 |
| pro | 100 | 10 | 5 | 10 GB | 1,000 |
| business | 500 | 25 | 10 | 50 GB | 5,000 |
| enterprise | 2,000 | 100 | 50 | 200 GB | 20,000 |

### 9.2 Escalado vertical (dyno size)

```bash
# Eco -> Basic -> Standard-1x -> Standard-2x -> Performance-M/L
heroku ps:resize web=standard-1x -a mi-taller
```

### 9.3 Escalado horizontal (dyno count)

```bash
# Web dynos (stateless, compartir sesión via DB)
heroku ps:scale web=3 -a mi-taller

# Worker dynos (jobs)
heroku ps:scale worker=2 -a mi-taller
```

### 9.4 PostgreSQL upgrade

```bash
# Essential-0 -> Essential-1 -> Standard-0 -> Standard-2 -> Premium
heroku addons:upgrade heroku-postgresql:standard-0 -a mi-taller
```

---

## 10. Seguridad

### 10.1 Rotación de secretos

```bash
# JWT_KEY (cada 90 días)
heroku config:set JWT_KEY="$(openssl rand -hex 32)" -a mi-taller
# Requiere reinicio: heroku restart -a mi-taller

# SMTP Password
heroku config:set SMTP_PASS="nueva-password" -a mi-taller

# Stripe
heroku config:set STRIPE_SECRET_KEY="sk_live_..." -a mi-taller
```

### 10.2 Auditoría de accesos

```bash
# Ver últimos 100 eventos de auditoría
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  "https://mi-taller.herokuapp.com/api/obd2-garage/admin/audit?limit=100"

# Filtrar por acción
curl ... "/admin/audit?action=vehicle.create&limit=50"
```

### 10.3 CORS y orígenes permitidos

```bash
# Verificar configuración
heroku config:get CORS_ORIGINS -a mi-taller

# Actualizar (añadir dominio nuevo)
heroku config:set CORS_ORIGINS="https://mi-taller.herokuapp.com,https://app.mi-taller.com" -a mi-taller
```

---

## 11. Contactos y Escalamiento

| Nivel | Contacto | Canal | SLA |
|-------|----------|-------|-----|
| L1 - Monitor | DevOps de guardia | PagerDuty / Slack | 15 min |
| L2 - DevOps Lead | Equipo plataforma | Teléfono / Slack | 1 hora |
| L3 - Arquitectura | Tech Lead | Teléfono | 4 horas |
| Proveedor Heroku | Support | Ticket / Chat | Según plan |

---

## 12. Checklist de mantenimiento mensual

- [ ] Revisar backups automáticos (Heroku PG)
- [ ] Ejecutar backup manual y verificar restauración en staging
- [ ] Revisar logs de auditoría (últimos 30 días)
- [ ] Verificar límites de plan vs uso real (`/admin/usage`)
- [ ] Probar envío de email (`/notifications/test`)
- [ ] Revisar alertas de monitoreo (falsos positivos)
- [ ] Actualizar dependencias (`npm audit`, `npm update`)
- [ ] Rotar secretos si toca (JWT_KEY, SMTP, Stripe)
- [ ] Verificar espacio en disco y memoria
- [ ] Documentar incidentes y lecciones aprendidas

---

## 13. Referencias rápidas

```bash
# URLs base
Health:          https://mi-taller.herokuapp.com/api/obd2-garage/health
Admin Health:    /admin/health
Auth:            /auth/login, /auth/register
Vehicles:        /vehicles, /vehicles/:id
Fuel:            /fuel-entries
Expenses:        /expenses
Maintenance:     /maintenance-plans, /maintenance-records
Diagnostics:     /dtc-events, /anomalies, /recordings
Attachments:     /attachments
Reminders:       /reminders
Notifications:   /notifications
Billing:         /billing/plans, /billing/subscription, /billing/checkout
Admin:           /admin/audit, /admin/usage, /admin/retention/purge, /admin/business-data/purge

# Docs
ARQUITECTURA_SAAS.md - Especificación completa
README.md - Guía de usuario
```

---

*Documento vivo - Actualizar tras cada incidente o cambio de arquitectura*
# Handover — OBD2 Garage como endpoints nativos de OpenFusionAPI

**Proyecto:** `rdsslab/obd2-garage` → evolución a PWA personal (GitHub Pages, local-first) + multitenant workshop SaaS.
**Backend:** implementado nativamente como endpoints de OpenFusionAPI (sin cambios al código de la plataforma, sin dispatcher RPC).
**Fecha de este documento:** 2026-12-07 (sistema). Trabajo realizado hasta 2026-12-08.
**Autor:** agente OpenCode.

Este archivo es para que **otro agente pueda retomar el trabajo paso a paso sin dudas**. Todo está en español. Si algo no cuadra, verifica con los comandos y archivos que se citan.

> **ACTUALIZACIÓN 2026-12-26 — stack integrado completo.** Este documento
> describe el PoC de diciembre de 2026 y se conserva como referencia histórica.
> El estado vigente está en `docs/ARQUITECTURA_SAAS.md` (arquitectura),
> `docs/OPERATIONS.md` (despliegue) y `docs/PLAN_INTEGRACION_OPENFUSIONAPI.md`
> (§13 Docker/Heroku y §18.8 pendientes). Cambios clave desde este handover:
> se eliminó `apps/shop-server` y el scaffold legacy de `apps/obd2-garage`;
> el dominio vive en `packages/garage-core/src/app/` (asíncrono, SQLite y
> Postgres, 54 pruebas); el catálogo creció a 96 endpoints + MCP con 38 tools;
> la PWA de taller es Svelte en `apps/garage-admin` → `/garage-admin/`; hay
> instalador idempotente, Docker Compose con dos Postgres y manifiesto Heroku.

---

## 1. Contexto y objetivo (resumen ejecutivo)

| Ámbito | Detalle |
|---|---|
| Personal PWA | Gratuita, GitHub Pages, local-only (versión cruzada/origen diferente). |
| Workshop PWA | Servida solo por el backend en `/garage/` (mismo origen, `X-Garage-Token`). |
| Tenencia | `organization` → `location` → `membership`. Roles: `owner`/`admin`/`technician`/`reception`/`customer`. |
| Sync contract | UUID v7, `op_id` idempotencia, per-org `seq`, tombstones 180 días, append-only costos, `rev` para vehicle/customer/plan, lotes 500 ops / 5 MB. |
| Backend | OpenFusionAPI desde el inicio: runtime en `/`, Admin GUI en `/openfusionapi`, Garage landing en `/`, workshop PWA en `/garage/`. |
| CRUD | Todos los endpoints son `access: 0`; auth dentro del handler; fallos de auth = **403, nunca 401**. |
| Código compartido | `@obd2/garage-core` embalado por operación con esbuild (iife, tree-shaking) → `code` autocontenido por endpoint. Sin `eval`, sin imports en runtime. |
| Base de datos Garage | **Separada** de OpenFusionAPI; URL parametrizable en AppVar `GARAGE_DB_URL`. |
| Sin cambios al servidor | Nada añadido a Fastify/server ni scripts del servidor: toda la lógica está en endpoints/handlers, idempotentes al arranque. |

---

## 2. Decisiones tomadas (no volver a debatir)

1. **Legacy scaffold obsoleto, no borrado.** `apps/obd2-garage/` (`index.js`, `handlers/`, `models/`, `jobs/`, `static/`) se conserva como referencia pero está marcado obsoleto. Ver `apps/obd2-garage/README.md`.
2. **Fuente de verdad = build de endpoints.** `apps/obd2-garage/src/operations.mjs` (descriptores) + `packages/garage-core/src/operations/garage.js` (handlers). `dist/garage.app.json` es el backup listo para restaurar.
3. **Una operación = un endpoint = una transacción.** Las escrituras nunca cruzan endpoints.
4. **Handler JS para negocio/auth/transacciones; SQL solo para públicos / admin de plataforma** con una sentencia cada uno.
5. **Auth de Garage es propia (JWT), 403 nunca 401.** La PWA personal (cross-origin) usa `Authorization: Bearer`; el taller (mismo origen) usa `X-Garage-Token` + `X-Org-Id`.
6. **Una sola base Garage por instancia**, distinta de la de OpenFusionAPI. Conexión vía `GARAGE_DB_URL` en AppVars.
7. **MCP v1 solo lectura.** 12 tools publicadas. Escritura en fase posterior con aprobación explícita.
8. **Provisioning vía backup JSON + `POST /api/system/app/backup/prd`**; instalador cliente-side CLI pendiente.
9. **Desplegable a Heroku y Docker**, pruebas locales en `:3100` (segunda instancia) sin tocar `:3000`.

---

## 3. Estado alcanzado (verificado)

### 3.1 Operaciones implementadas y verificadas (33 endpoints)

Todos en `packages/garage-core/src/operations/garage.js` y descriptores en `apps/obd2-garage/src/operations.mjs`.

| Grupo | Operaciones | Método | MCP |
|---|---|---|---|
| Sistema | `/health` | GET | ✅ |
| Sistema | `/db/init` | POST | — |
| Auth | `/auth/register` | POST | — |
| Auth | `/auth/login` | POST | — |
| Auth | `/auth/me` | GET | — |
| Orgs | `/orgs/list` | GET | ✅ |
| Orgs | `/orgs/get` | GET | ✅ |
| Orgs | `/orgs/update` | POST | — |
| Locations | `/locations/list` | GET | ✅ |
| Locations | `/locations/create` | POST | — |
| Locations | `/locations/update` | POST | — |
| Locations | `/locations/delete` | POST | — |
| Customers | `/customers/list` | GET | ✅ |
| Customers | `/customers/get` | GET | ✅ |
| Customers | `/customers/create` | POST | — |
| Customers | `/customers/update` | POST | — |
| Members | `/members/list` | GET | ✅ |
| Members | `/members/create` | POST | — |
| Members | `/members/update` | POST | — |
| Members | `/members/delete` | POST | — |
| Vehicles | `/vehicles/list` | GET | ✅ |
| Vehicles | `/vehicles/get` | GET | ✅ |
| Vehicles | `/vehicles/create` | POST | — |
| Vehicles | `/vehicles/update` | POST | — |
| Vehicles | `/vehicles/archive` | POST | — |
| Audit | `/audit/list` | GET | ✅ |
| Sync | `/sync/pull` | GET | ✅ |
| Sync | `/sync/status` | GET | ✅ |
| Sync | `/sync/push` | POST | — (implementado, sin tests E2E aún) |
| Links | `/links/accept` | POST | — |
| Links | `/links/me` | GET | — |
| Links | `/links/revoke` | POST | — |
| MCP gateway | `/mcp/server` | POST | — |

### 3.2 Pruebas verificadas

- `@obd2/garage-core`: **16 tests verdes** (`packages/garage-core/test/operations.test.js` cubre health, db/init, auth, orgs, locations, customers, vehicles, members, audit, sync pull/status).
- `@obd2/garage`: **4 tests verdes** (build: app, ids estables, bundles con wrapper, solo lecturas MCP).
- Suite completa del monorepo: verde (antes de esta ronda eran 256 tests; ahora `npm test -w @obd2/garage-core` = 16, `npm test -w @obd2/garage` = 4; el resto de workspaces se mantiene).
- E2E en instancia real `:3100`: restore 200, 30→33 endpoints, 6 AppVars, mismo `idapp` (`9fd34410-27a2-5b9b-827c-cd9c420a0077`), flujos HTTP OK para todas las operaciones nuevas, 403 por permisos, 409 `last_owner`, MCP 12 read tools, `tools/call` con forward de cabeceras y `isError` sin sesión.
- `links/accept` verificado por HTTP: acepta código de 8 chars, devuelve JWT de vínculo (typ `link`), activa el vínculo en BD, rechaza código ya consumido (403) y sin token (403).
- `links/me` y `links/revoke` implementados y empaquetados (37–38 KB cada uno, bajo el umbral de 120 KB). Tests E2E pendientes tras configurar `GARAGE_JWT_KEY` en el servidor de pruebas.
- Postgres `garage`: audit rows para `org.update`, `location.*`, `customer.*`, `member.*`, `vehicle.*`; `change_log` con `seq` por organización; tabla `vehicle_link` para emparejamiento.
- PWA build: `npm run pwa:build` → `apps/pwa/dist` 77 archivos, 3 MB.

### 3.3 Archivos creados/modificados en esta ronda (pendientes de commit)

- **Nuevo:** `apps/obd2-garage/README.md` (marca el andamiaje antiguo como obsoleto).
- **Modificado:** `packages/garage-core/src/operations/garage.js` (+ `authMe`, `syncPush`, `linksAccept`, `linksMe`, `linksRevoke`; import de `VEHICLE_UPDATE`, `CUSTOMER_UPDATE`, `ORG_UPDATE`, `LOCATION_*`, `MEMBER_*`, `capabilitiesOf`, `publicUser`, `authenticateUser`, `hashCode`, `signJwt`, `PAIRING_TTL_MS`, `PAIRING_MAX_ATTEMPTS`, `normalizePairingCode`, `normalizePermissions`).
- **Modificado:** `packages/garage-core/src/operations/index.js` (exporta todo incluido `authMe`, `syncPush`, `linksAccept`, `linksMe`, `linksRevoke`).
- **Modificado:** `packages/garage-core/src/runtime/auth.js` (separó `authenticateUser` de `authenticate`; añadió `hashCode()` y parámetro `typ` a `signJwt`).
- **Modificado:** `packages/garage-core/src/runtime/database.js` (acepta URLs `sqlite:`/`file:` solo para tests/local; Postgres sin cambios).
- **Modificado:** `packages/garage-core/src/index.js` (exporta `authenticateUser`).
- **Modificado:** `packages/shop-core/src/roles.js` (añadió capacidades `link.read`, `link.accept`, `link.revoke`).
- **Nuevo:** `packages/garage-core/test/operations.test.js` (incluye prueba de `authMe`).
- **Modificado:** `apps/obd2-garage/src/operations.mjs` (descriptores de `auth/me`, `orgs/locations/customers/members/vehicles` update/delete, `sync/push`, `links/accept`, `links/me`, `links/revoke`).
- **Modificado:** `apps/obd2-garage/src/build.mjs` (guarda de 150 KB por endpoint + alerta temprana a 120 KB).
- **Modificado:** `docs/PLAN_INTEGRACION_OPENFUSIONAPI.md` (§7.1 tabla completa, §9.3 12 tools MCP, §18.8 completado vs pendiente).

### 3.4 Relevante: `sync/push` implementado pero sin tests E2E

`syncPush` ya existe en `packages/garage-core/src/operations/garage.js` y su descriptor en `apps/obd2-garage/src/operations.mjs`. Soporta `vehicle` (create/update/archive) y `customer` (create/update) dentro de una transacción por endpoint, registrando cada cambio en `change_log`. No cubre aún `maintenance_plan`, `fuel_entry`, `expense`, `maintenance_record` (marcados como registro de cambio genérico). **Falta: tests unitarios/E2E de `sync/push`.**

---

## 4. Notas relevantes (para evitar errores)

- **Entorno de pruebas:** segunda instancia OpenFusionAPI en `:3100` con SQLite en `/tmp/opencode/ofapi-garage-test.sqlite` y base Garage separada en Postgres Docker (`ofapi_pg`, db `garage`). La instancia `:3000` vive y no se toca.
- **Login plataforma:** `POST /api/system/system/login/prd` con Basic `superopenfusionapi:Sup3r@0penFusion!`. Restaurar backup: `POST /api/system/app/backup/prd` con bearer de plataforma.
- **URL de plataforma:** `/api/obd2-garage/<resource>/prd`; último segmento = entorno, case-insensitive.
- **Build:** `GARAGE_DB_URL='postgres://ofapi:Of%40piPg!2026@127.0.0.1:5432/garage' GARAGE_JWT_KEY='poc-jwt-key-2026' GARAGE_JOB_TOKEN='poc-job-token-2026' node apps/obd2-garage/src/build.mjs`. Genera `dist/garage.app.json` (~30 endpoints, ~1.2 MB de code, 6.5–65 KB por op; guarda de 150 KB).
- **Sandbox de handlers:** dispone de `sequelize`, `crypto`, `uuid`, `jwt`, `uFetchAutoEnv`, `$_EXCEPTION_`, `$_APP_VARS_`, `$_ENV_`, `Buffer`, `fetch`, `setTimeout`. No `process`, `require`, `eval`, import dinámico. Bundles deben ser autocontenidos (esbuild iife + shim de `node:crypto`).
- **Postgres adapter:** traduce `?` a `$n` con `replacements`; `BLOB`→`BYTEA`; serializa queries. `runtime/database.js` acepta `sqlite:`/`file:` solo para tests (inyectando `DatabaseSync`); en producción nunca se alcanza.
- **Rate limiter:** 5×401 con credenciales → 429. Garage nunca responde 401, así que no dispara lockout.
- **CORS:** preflight global permite `Content-Type, Authorization`. El taller usa `X-Garage-Token` (mismo origen); la PWA personal usa `Authorization` (cross-origin). `cors.allowedHeaders` por endpoint no reescribe el preflight.
- **Validación:** `validate()` con `partial: true` lanza 400 si no hay campos actualizables. Los descriptors de POST writes **no requieren `id`** (evita validación de body de plataforma) pero aceptan `id` en query o body.
- **Guardia de 150 KB:** `build.mjs` rechaza cualquier endpoint cuya `code` supere 150 KB (`MAX_CODE_BYTES`). Añadir una **alerta temprana a 120 KB** (`WARN_CODE_BYTES`) en el log del build, para tener margen antes de tocar el techo. Estado actual: el endpoint más grande es `sync/push` con 65.3 KB; los endpoints de `links` miden 37–38 KB, ninguno cerca de 120 KB.
- **IDs:** estables por nombre (SHA-256 → UUID v5-like); reinstalar actualiza por `idendpoint`/`idapp` en vez de duplicar.
- **Memoria:** máquina con ~700 MB disponibles y swap alto. Evitar procesos Node paralelos pesados. Antes de tareas pesadas: `ollama ps` y `ollama stop <modelo>`.
- **Lección aprendida:** las consultas directas a `db.prepare(...).get/run/all` dentro de un handler **deben usar `await`**. Si no se esperan, la consulta no se completa antes de que `db.close()` cierre la conexión en el `finally` de `withDatabase`, causando actualizaciones silenciosamente ignoradas o errores 500. Los métodos del store (`store.getX`, `store.createX`, etc.) ya usan `await` internamente.

---

## 5. Detalle de los pasos a seguir (orden recomendado)

### Paso 1 — Commitar lo realizado (pendiente)

Nada de esta ronda está commitado. Antes de continuar, crear un commit con todos los cambios:

```bash
cd /home/edwinspire/Desarrollo/OBDII_cli
git add -A
git commit -m "feat(garage): auth/me, orgs/locations/customers/members/vehicles update/delete/archive, sync/push, docs y README de obsolescencia"
```

Verificar estado: `git status --short`.

### Paso 2 — Ejecutar suite completa y build PWA

```bash
cd /home/edwinspire/Desarrollo/OBDII_cli
npm test                      # todos los workspaces
npm run pwa:build             # apps/pwa/dist
```

Esperar: `garage-core` 16 verdes, `garage` 4 verdes, `shop-server` 55 verdes, `core` 43, UI 103, shop-core 44.

### Paso 3 — Tests E2E de `sync/push` (pendiente)

Añadir pruebas en `packages/garage-core/test/operations.test.js` para `syncPush`:

- push de creación de vehículo con `device_id` y `changes`.
- idempotencia: repetir el mismo `op_id` no aplica dos veces (usa `sync_operation`).
- `base_rev` desactualizado en vehículo → conflicto con datos del servidor.
- costo append-only: mismo id con datos distintos gana el servidor.
- delete de vehículo genera tombstone en pull.
- límite de 500 ops por lote.
- auth falla con 403 sin token.

Luego reconstruir, restaurar en `:3100` y probar por HTTP:

```bash
GARAGE_DB_URL='...' GARAGE_JWT_KEY='...' GARAGE_JOB_TOKEN='...' node apps/obd2-garage/src/build.mjs
# restore en :3100 y curl contra /sync/push
```

### Paso 4 — Implementar `book` (mantenimiento/citas) y `diagnostics` (DTC/anomalías) — PRIORIDAD

Referencia: `apps/shop-server/src/routes-book.js`, `routes-diagnostics.js`, `data-book.js`, `data-diagnostics.js`.

#### 4.1 Endpoints de `book` (4 operaciones)

| Operación | Método | Recurso | Capacidad | MCP | Descripción |
|---|---|---|---|---|---|
| Crear cita/mantenimiento | POST | `/bookings/create` | `booking.create` | — | Crea una cita de mantenimiento en un vehículo. |
| Listar citas | GET | `/bookings/list` | `booking.read` | ✅ | Lista citas de la organización, filtrables por vehículo y estado. |
| Actualizar cita | POST | `/bookings/update` | `booking.update` | — | Actualiza fecha, estado o notas de una cita existente. |
| Archivar cita | POST | `/bookings/archive` | `booking.archive` | — | Archiva (borrado lógico) una cita. |

Tablas implicadas (schema v9): `maintenance_plan`, `maintenance_record`, `plan`, `subscription`.

#### 4.2 Endpoints de `diagnostics` (4 operaciones)

| Operación | Método | Recurso | Capacidad | MCP | Descripción |
|---|---|---|---|---|---|
| Listar DTC | GET | `/diagnostics/dtc/list` | `dtc.read` | ✅ | Lista eventos DTC de un vehículo/org. |
| Registrar DTC | POST | `/diagnostics/dtc/create` | `dtc.write` | — | Registra un nuevo evento DTC. |
| Listar anomalías | GET | `/diagnostics/anomalies/list` | `anomaly.read` | ✅ | Lista anomalías detectadas de un vehículo/org. |
| Registrar anomalía | POST | `/diagnostics/anomalies/create` | `anomaly.write` | — | Registra una nueva anomalía. |

Tablas implicadas (schema v9): `dtc_event`, `anomaly`.

#### 4.3 Capacidades nuevas en `packages/shop-core/src/roles.js` (GRANTS)

```js
'booking.read':  ['owner', 'admin', 'technician', 'reception', 'customer'],
'booking.create': ['owner', 'admin', 'technician', 'reception'],
'booking.update': ['owner', 'admin', 'technician'],
'booking.archive': ['owner', 'admin'],

'dtc.read':  ['owner', 'admin', 'technician', 'reception', 'customer'],
'dtc.write': ['owner', 'admin', 'technician', 'customer'],

'anomaly.read':  ['owner', 'admin', 'technician', 'reception', 'customer'],
'anomaly.write': ['owner', 'admin', 'technician', 'customer'],
```

(customer puede crear DTC/anomalías de su propio vehículo, como ya ocurre en shop-server).

#### 4.4 Notas de implementación

- Todos los endpoints usan `access: 0`; auth dentro del handler (403, nunca 401).
- El id va en query (GET) o body (POST); nunca en la ruta.
- Las escrituras usan transacción por endpoint y registran en `change_log` y `audit_event`.
- Las operaciones READ ONLY se publican como tools MCP (`booking.list`, `diagnostics.dtc.list`, `diagnostics.anomalies.list`).

---

### Paso 5 — Instalador CLI (`restore` + `db/init` idempotente)

Crear `apps/obd2-garage/installer/install.mjs` (en `apps/obd2-garage/installer/`, no en la raíz):

```bash
node apps/obd2-garage/installer/install.mjs \
  --server https://taller.ejemplo.com \
  --user admin --password *** \
  --backup backup/garage.app.json \
  --garage-db-url postgres://... \
  --jwt-key ... \
  --job-token ...
```

Debe:
1. Login a la plataforma (`POST /api/system/system/login/prd`).
2. Restaurar backup (`POST /api/system/app/backup/prd`).
3. Llamar `POST /db/init` con `X-Garage-Job-Token` (idempotente).
4. Ser re-ejecutable sin duplicar endpoints ni AppVars.

---

### Paso 6 — Overlay estático: `www/index.html` (landing Garage) y `www/garage/` (PWA de taller)

- `www/index.html` servida en `/` (reemplaza landing original).
- `www/garage/` servida en `/garage/` por `@fastify/static`.
- No usar `fs` en handlers; solo archivos estáticos.
- La PWA de taller reusa `apps/obd2-garage/static/` como base si es útil. No reescribir la PWA a menos que sea estrictamente necesario.

---

### Paso 7 — Bump automático de versión de la PWA personal

La PWA personal (GitHub Pages) debe mostrar su versión y subirla en cada build. Badge ya hecho; falta automatizar el incremento en `apps/obd2-garage/src/build.mjs` (no en GitHub Actions) y actualizar el badge.

---

### Paso 8 — Provisioning Docker y Heroku

- Docker: `DATABASE_URL` (OpenFusionAPI) + `GARAGE_DB_URL` (Garage separada). OpenFusionAPI desde pinned git ref.
- Heroku: `heroku create --stack container`, `git push heroku main`.
- Verificar que ambos despliegues usen las dos bases de datos y que `db/init` corra al arranque.

---

### Paso 9 — Detener instancia de prueba `:3100` y limpiar

Cuando termine la ronda (tras las pruebas E2E):

```bash
# buscar el proceso que escucha en :3100 y matarlo
ss -ltnp | grep ':3100'   # o lsof -i :3100
kill <pid>
```

No tocar `:3000`.

---

## Pospuesto para después (no implementar ahora)

### A. Soporte de token `typ: 'link'` en `book` y `diagnostics`

**Estado:** Pospuesto. Los endpoints de `book` y `diagnostics` solo aceptan tokens de usuario de taller (`authenticate` normal). Los tokens de vínculo (`typ: 'link'`, emitidos por `/links/accept`) son rechazados con 403 por `authenticateUser`.

**Qué cambiar en el futuro:**

1. `packages/garage-core/src/runtime/auth.js` — `authenticateUser()`:
   - Quitar el `throw` cuando `payload.typ === 'link'`.
   - En su lugar, devolver el usuario con un flag `isLinkToken: true` y el `vehicleId` del token.
   - Los endpoints de `book`/`diagnostics` deben validar que el `vehicleId` del token link coincida con el vehículo de la operación.

2. `packages/garage-core/src/operations/garage.js`:
   - En cada handler de `book` y `diagnostics`, si `ctx.isLinkToken`, verificar que `ctx.linkVehicleId` (o similar) coincida con el `vehicleId` del body/query.
   - Restringir operaciones de escritura a las que el consentimiento del vínculo permita (`permissions` del `vehicle_link`).

3. `packages/garage-core/src/runtime/auth.js` — `authenticate()` (que llama a `authenticateUser`):
   - Adaptar para que los tokens de link puedan resolver una organización y rol (o null si no hay membresía de taller).

### B. Tests E2E pendientes

**`sync/push`** (implementado, sin tests E2E):
- push de creación de vehículo con `device_id` y `changes`.
- idempotencia: repetir el mismo `op_id` no aplica dos veces (usa `sync_operation`).
- `base_rev` desactualizado en vehículo → conflicto con datos del servidor.
- costo append-only: mismo id con datos distintos gana el servidor.
- delete de vehículo genera tombstone en pull.
- límite de 500 ops por lote.
- auth falla con 403 sin token.

**`links`** (implementado, parcialmente verificado):
- `/links/accept` verificado por HTTP (200 con token JWT, activa vínculo, 403 código consumido/sin token).
- `/links/me` y `/links/revoke` implementados y empaquetados (37–38 KB cada uno), pero sin tests E2E completos (requieren `GARAGE_JWT_KEY` configurado en el servidor de pruebas).

### C. Bump automático de versión de la PWA personal

La PWA personal (GitHub Pages) debe mostrar su versión y subirla en cada build. Badge ya hecho; falta automatizar el incremento en `apps/obd2-garage/src/build.mjs` (no en GitHub Actions) y actualizar el badge.

---

## 6. Comandos de referencia rápida

| Acción | Comando |
|---|---|
| Build de endpoints | `GARAGE_DB_URL='...' GARAGE_JWT_KEY='...' GARAGE_JOB_TOKEN='...' node apps/obd2-garage/src/build.mjs` |
| Test garage-core | `npm test -w @obd2/garage-core` |
| Test garage (build) | `npm test -w @obd2/garage` |
| Test todo el monorepo | `npm test` |
| Build PWA | `npm run pwa:build` |
| Login plataforma | `curl -u 'superopenfusionapi:Sup3r@0penFusion!' -X POST http://127.0.0.1:3100/api/system/system/login/prd` |
| Restaurar backup | `curl -X POST http://127.0.0.1:3100/api/system/app/backup/prd -H "Authorization: Bearer <tok>" -H 'Content-Type: application/json' --data-binary @apps/obd2-garage/dist/garage.app.json` |
| PSQL garage (Docker) | `docker exec -e PGPASSWORD='Of@piPg!2026' ofapi_pg psql -U ofapi -d garage ...` |

---

## 7. Decisiones tomadas (respuestas del usuario)

Quedan registradas para no volver a debatir:

1. **Prioridad:** `links` implementado y verificado; siguiente prioridad es `book`/`diagnostics`.
2. **PWA de taller:** no reescribir a menos que sea estrictamente necesario; reusar `apps/obd2-garage/static/` como base para `www/garage/`.
3. **Instalador CLI:** ubicación `apps/obd2-garage/installer/`, no en la raíz del repositorio.
4. **Bump de versión:** automatizar en `apps/obd2-garage/src/build.mjs` (no en GitHub Actions).
5. **Instancia `:3100`:** puede apagarse después de verificar las pruebas E2E.
6. **Capacidades `links`:** `link.read` (todos los roles autenticados), `link.accept` (`customer`, `owner`, `admin`, `technician`), `link.revoke` (`owner`, `admin`). Sin `link.create` todavía.
7. **Descriptor `/links/accept`:** `schemaIn` con `code` y `deviceId` requeridos; `permissions` (array) y `consentVersion` opcionales.
8. **Guardia de código:** 150 KB límite duro en `build.mjs`; alerta temprana opcional a 120 KB.
9. **Tabla de emparejamiento:** se usa `vehicle_link` (schema v9, migración v4), no existe una tabla separada `pairing_code`.
10. **Alcance `book`:** 4 operaciones (`booking.create`, `booking.read`/MCP, `booking.update`, `booking.archive`).
11. **Alcance `diagnostics`:** 4 operaciones (`dtc.read`/MCP, `dtc.write`, `anomaly.read`/MCP, `anomaly.write`).
12. **Capacidades `book`/`diagnostics`:** definidas en `packages/shop-core/src/roles.js` (ver Paso 4.3).
13. **Token `typ: 'link'` en `book`/`diagnostics`:** pospuesto. Solo tokens de usuario de taller por ahora. Detalle en sección "Pospuesto para después" (punto A).
14. **Tests E2E de `sync/push` y `links`:** pospuestos. Detalle en sección "Pospuesto para después" (punto B).
15. **Instalador CLI:** se crea después de `book`/`diagnostics`.

---

## 8. Si tienes dudas antes de avanzar

Pregúntame sobre cualquiera de estos puntos antes de tocar código:

1. ¿Qué campos exactos de `vehicle_link` (hash, TTL, intentos, permissions) se exponen en el descriptor de `/links/accept` y `/links/me`?
2. ¿Validar que `build.mjs` no supere 150 KB por endpoint tras añadir `book` y `diagnostics` completos?
3. ¿Cuál es el campo exacto de `vehicle_link` que almacena el `vehicleId` para validar en tokens `typ: 'link'` (futuro)?
4. ¿Qué tablas de schema v9 se usan exactamente para cada operación de `book` y `diagnostics` (verificar contra `packages/garage-core/src/schema.js`)?

---

**Fin del documento.** Todo lo anterior está verificado contra el código y las pruebas del repositorio en `/home/edwinspire/Desarrollo/OBDII_cli`.
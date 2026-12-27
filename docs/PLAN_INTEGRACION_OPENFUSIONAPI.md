# Plan de integración nativa con OpenFusionAPI (sin RPC)

Estado: **Fase 0 (PoC) verificada contra una instancia real** el 2026-12-07;
el resto de fases sigue en diseño. Sustituye al plan anterior (RPC único) y al
primero rechazado (handlers registrados en `src/lib/index.js`). Regla dura:
**cero cambios en el código fuente de la plataforma** (`libOpenFusionAPI`,
`OpenFusionAPI`, GUI).

La PoC se ejecutó sobre una segunda instancia (`:3100`, SQLite) y una base
Postgres separada (`garage`). Cambió dos decisiones del diseño previo: la PWA
personal **sí** usa `Authorization: Bearer` (por CORS) y la autenticación de
Garage **nunca** responde 401. Ver §17.

Principio central: **una operación de negocio = un endpoint**. Cada endpoint
tiene su ruta, su contrato (`json_schema`), su autorización, su tool MCP y, si
escribe, su propia transacción. No hay dispatcher genérico ni sobre RPC.

Fuente funcional: `docs/ARQUITECTURA_SAAS.md` (esquema v9, sync, retención,
catálogo). Este documento define cómo se empaqueta y se ejecuta en
OpenFusionAPI.

---

## 1. Principios

1. **La plataforma no se toca.** Nada de rutas, plugins, hooks ni registros en
   `libOpenFusionAPI`/`OpenFusionAPI`.
2. **Un endpoint por operación.** Rutas estáticas y explícitas
   (`/vehicles/get`, `/vehicles/create`, `/sync/push`, …). Sin `:id` en la
   ruta: la plataforma resuelve por recurso exacto y el último segmento es el
   entorno.
3. **La transacción vive en el endpoint.** Si una operación escribe varias
   tablas, su handler JS abre una transacción y la cierra él mismo. Nunca se
   reparte una escritura entre endpoints.
4. **Reutilización en build, no en runtime.** El código fuente es modular
   (`packages/garage-core`); el build incrusta en cada endpoint solo lo que
   importa. Sin `eval`, sin `import` dinámico, sin duplicar a mano.
5. **Base de datos separada.** Garage usa `GARAGE_DB_URL`; las tablas `ofapi_*`
   no se tocan.
6. **MCP nativo.** Cada endpoint de lectura declara `mcp` y `json_schema.in` y
   se publica como tool tipada. La app `system` ya funciona así.
7. **Provisioning reproducible.** Un backup JSON autocontenido se restaura con
   `POST /api/system/app/backup/prd`. El instalador es un CLI de cliente.
8. **Assets estáticos.** Landing y PWA de taller son archivos en `www/`; el
   sandbox no tiene `fs`.

---

## 2. Arquitectura resultante

```
https://taller.ejemplo.com/
├── /                         → www/index.html        (landing de Garage)
├── /garage/                  → www/garage/           (PWA de taller)
├── /garage/vendor/shop-core/ → módulos puros          (uuidv7, sync, caché)
├── /openfusionapi/           → www/openfusionapi/    (Admin GUI intacta)
└── /api/obd2-garage/...      → endpoints desde la BD
    ├── /auth/login/prd
    ├── /vehicles/list/prd
    ├── /vehicles/get/prd
    ├── /vehicles/create/prd
    ├── /sync/push/prd
    ├── /mcp/server/prd          (handler MCP: publica las tools)
    ├── /db/init/prd             (migraciones + seed)
    ├── /health/prd
    └── /jobs/{notifications,reminders,purge}/prd
```

La PWA personal sigue en GitHub Pages. Solo cambia su cliente HTTP: rutas de
operación + sufijo `/prd` + `Authorization: Bearer <garage-token>` (ver §3 y
§7.2: es cross-origin y la plataforma solo permite esa cabecera en el
preflight).

---

## 3. Decisiones cerradas

| Tema | Decisión |
|---|---|
| Dispatcher | **No hay**. Una operación = un endpoint |
| Rutas | Estáticas y explícitas; ids en query o body |
| Entorno | `prd` (y `dev`/`qa`). El último segmento de la ruta es obligatorio |
| Handler | `JS` para negocio/auth/transacciones; `SQL` solo para operaciones públicas o de plataforma de una sola sentencia |
| Auth Garage (taller) | JWT HS256 propio en **`X-Garage-Token`** (mismo origen: sin preflight) |
| Auth Garage (personal) | JWT HS256 propio en **`Authorization: Bearer`** (cross-origin: es la única cabecera que el preflight admite) |
| Errores de auth Garage | **Siempre 403, nunca 401.** Un 401 con `Authorization` cuenta para el lockout global de la plataforma y bloquea incluso endpoints públicos desde esa IP |
| Org | `X-Org-Id` (taller, validado contra membresía); en la PWA personal se deriva del token de vínculo. Nunca se acepta del body |
| Sesión PWA | Token en `localStorage`. Sin cookies: `path=/garage` no viaja a `/api/...` |
| BD | Adaptador dialect-aware; `new Sequelize(url, {pool:{max:2,min:0}})` por request, `close()` en `finally` |
| Transacciones | `sequelize.transaction` dentro del handler; el endpoint es la unidad atómica |
| Código compartido | `packages/garage-core`, inlining con esbuild por operación |
| MCP | Un tool por endpoint de lectura (`mcp.enabled`); servidor `POST /mcp/server` |
| Provisioning | Backup JSON + `POST /api/system/app/backup/prd` |
| Assets | `www/index.html` + `www/garage/` |
| Docker/Heroku | Plataforma desde ref fijado; dos bases (`DATABASE_URL`, `GARAGE_DB_URL`) |

---

## 4. Modelo de endpoints

### 4.1 Handler `JS` (negocio)

Es el handler por defecto. Puede validar el JWT de Garage, resolver la
membresía, comprobar el rol, abrir una transacción y escribir varias tablas.

```js
// code del endpoint (generado por build)
const { handler } = __garage_vehicles_create;
$_RETURN_DATA_ = await handler({
  request, reply, sequelize,
  env: $_ENV_, vars: $_APP_VARS_,
});
```

Dentro del handler (código fuente, no el bundle):

```js
export async function handler({ request, sequelize, vars, env }) {
  const db = await openGarageDb(sequelize, vars, env);   // Sequelize + dialect
  try {
    const ctx = await authenticate(request, db);          // Bearer o X-Garage-Token + org
    requireRole(ctx, 'technician');
    return await db.transaction(async (tx) => {
      const vehicle = await createVehicle(tx, ctx.orgId, request.body);
      await logChange(tx, ctx, 'vehicle', vehicle.id, 'create', vehicle);
      await audit(tx, ctx, 'vehicle.create', vehicle.id, { after: vehicle });
      return { item: vehicle };
    });
  } finally {
    await db.close();
  }
}
```

Reglas:

- `transaction: true` obliga a que el handler reciba un `db` ligado a la
  transacción; el wrapper hace `commit` o `rollback`.
- Nunca se llama a otro endpoint para escribir.
- Los helpers puros (validación, fechas, uuid, JWT, permisos) están en
  `garage-core` y se incrustan en el bundle.
- `authenticate` lee primero `Authorization: Bearer` (PWA personal) y si no
  hay, `X-Garage-Token` (PWA de taller). Cualquier fallo de auth responde
  **403** con `{ code: 'GARAGE_AUTH_REQUIRED' }`; nunca 401 (ver §3 y §17).

### 4.2 Handler `SQL` (solo casos acotados)

El handler `SQL` ejecuta **una** consulta con parámetros (`:param` o `$param`)
contra la conexión de `custom_data`, que apunta a la AppVar
`$_VAR_GARAGE_DB` (objeto JSON con `database`, `username`, `password`,
`options`). No ejecuta código propio ni valida el JWT de Garage.

Por eso se reserva para:

- operaciones **públicas** (catálogo de planes, ping de BD),
- operaciones de **plataforma** (`access: 2`), no de taller,
- consultas de una sola sentencia sin reglas de negocio.

**No** se usa para datos por organización: el `org_id` no puede venir del
cliente y el handler SQL no puede verificarlo. Toda operación con tenencia va
en `JS`.

El build aplica un guardrail: un endpoint `SQL` con `access: 0` debe declararse
`public: true` y no puede tocar tablas con `org_id`.

### 4.3 Endpoints de infraestructura

| Método | Recurso | Handler | Auth | Función |
|---|---|---|---|---|
| POST | `/db/init` | JS | job token u owner | Migraciones + seed idempotente |
| GET | `/health` | JS | pública | `{ ok, schema, build, db }` |
| POST | `/jobs/notifications` | JS | job token | Dispatch |
| POST | `/jobs/reminders` | JS | job token | Recordatorios |
| POST | `/jobs/purge` | JS | job token | Retención |
| POST | `/mcp/server` | MCP | `Bearer`/`X-Garage-Token` reenviados a cada tool | Publica tools |

`db/init` y los jobs comparan `X-Garage-Job-Token` con la AppVar
`GARAGE_JOB_TOKEN`. No se usan API keys de plataforma.

---

## 5. Código compartido: `packages/garage-core`

Se extrae el núcleo probado de `apps/shop-server/src` a un paquete:

```
packages/garage-core/
├── src/
│   ├── schema.js          # v9 → v10 portable
│   ├── db/
│   │   ├── adapter.js     # ? → $n, binds, transacciones
│   │   ├── postgres.js
│   │   └── sqlite.js      # solo tests de paridad
│   ├── auth.js            # JWT HS256 propio, hash de contraseñas
│   ├── errors.js
│   ├── validation.js      # reexporta shop-core
│   ├── data/              # data.js, data-book.js, data-sync.js, …
│   ├── runtime.js         # authenticate, requireRole, audit, logChange
│   └── operations/
│       ├── auth.login.js
│       ├── vehicles.list.js
│       ├── vehicles.get.js
│       ├── vehicles.create.js
│       ├── sync.push.js
│       └── …
└── test/
```

- `apps/shop-server` pasa a ser un adaptador HTTP local sobre `garage-core`
  (para desarrollo/autoalojamiento y para conservar los 55 tests).
- `apps/obd2-garage` consume el mismo paquete y genera los endpoints.
- No hay dos copias de la lógica: la fuente es `garage-core`.

### 5.1 Registro de operaciones

```js
// garage-core/src/operations/vehicles.get.js
export const meta = {
  handler: 'JS',
  method: 'GET',
  resource: '/vehicles/get',
  access: 0,
  timeout: 15,
  title: 'Get vehicle',
  description: 'READ ONLY: returns one vehicle of the active organization.',
  roles: ['owner', 'admin', 'technician', 'reception', 'customer'],
  transaction: false,
  json_schema: {
    in: { enabled: true, schema: {
      type: 'object',
      properties: { id: { type: 'string', format: 'uuid' } },
      required: ['id'],
      additionalProperties: false,
    }},
    out: { enabled: true, schema: { type: 'object' } },
  },
  mcp: {
    enabled: true,
    name: 'garage_vehicle_get',
    title: 'Get vehicle',
    operation_mode: 'read',
  },
};

export async function handler(ctx) { /* … */ }
```

El build valida:

- `resource` en minúsculas, empieza por `/`, único por `method`.
- `mcp.name` único en la app.
- `json_schema` sin palabras que la plataforma normaliza y descarta
  (`if`, `then`, `else`, `patternProperties`, `prefixItems`, `contains`,
  `dependentSchemas`, `unevaluatedProperties`).
- `access: 0` en todos los endpoints de la app y **ningún** `statusCode: 401`
  en el código (guardrail de texto sobre el bundle); los errores de auth
  Garage son 403.
- La app declara un origen CORS global explícito para la PWA personal
  (GitHub Pages). **No** se confía en `cors.allowedHeaders` por endpoint: no
  afecta al preflight `OPTIONS` (ver §17).
- Un endpoint con `org_id` no puede ser `handler: 'SQL'`.

---

## 6. Build: de operación a endpoint

`apps/obd2-garage/build.mjs`:

1. Lee el registro de operaciones.
2. Para cada `handler: 'JS'`, hace `esbuild.bundle` del handler y sus imports:
   `bundle: true`, `format: 'iife'`, `globalName: '__garage_<op>'`,
   `platform: 'neutral'`, `target: 'node20'`, `treeShaking: true`.
3. Inyecta shims para los globales que la plataforma ya provee
   (`sequelize`, `crypto`, `uuid`, `jwt`), sin `import` de Node.
4. Envuelve el bundle en el cuerpo que espera el VM y asigna
   `$_RETURN_DATA_`.
5. Para `handler: 'SQL'`, guarda el SQL en `code` y `"$_VAR_GARAGE_DB"` en
   `custom_data`.
6. Genera `backup/garage.app.json` con app, vars (placeholders), endpoints,
   tasks y el servidor MCP.
7. Fija UUIDs estables para `idapp`, `idendpoint` y `idtask`.

Criterios de aceptación del build:

- `garage.app.json` < 5 MB.
- Ningún endpoint supera 150 KB de `code`.
- El build falla si una operación usa `import` de un builtin de Node o `eval`.
- El build falla si dos operaciones comparten `(method, resource)` o
  `mcp.name`.

> Verificado en la plataforma: `codeGeneration.strings = false` y no hay
> `importModuleDynamically`; por eso el bundle no puede usar `eval` ni `import`
> en runtime. Los globales inyectados sí están disponibles.

---

## 7. Contrato HTTP

### 7.1 Estilo

Recursos estáticos con verbo en la ruta. Es explícito, evita `PATCH` (el CORS
por defecto de la plataforma no lo incluye) y coincide con el nombre de la
tool MCP.

| Operación | Método | Recurso | Datos | MCP |
|---|---|---|---|---|
| Health | GET | `/health` | — | ✅ |
| DB init | POST | `/db/init` | — | — |
| Register | POST | `/auth/register` | body | — |
| Login | POST | `/auth/login` | body | — |
| Yo | GET | `/auth/me` | — | — |
| Listar organizaciones | GET | `/orgs/list` | — | ✅ |
| Obtener org | GET | `/orgs/get` | — | ✅ |
| Actualizar org | POST | `/orgs/update` | body | — |
| Listar ubicaciones | GET | `/locations/list` | — | ✅ |
| Crear ubicación | POST | `/locations/create` | body | — |
| Actualizar ubicación | POST | `/locations/update` | body con `id` | — |
| Archivar ubicación | POST | `/locations/delete` | body con `id` | — |
| Listar clientes | GET | `/customers/list` | query | ✅ |
| Obtener cliente | GET | `/customers/get` | `?id=` | ✅ |
| Crear cliente | POST | `/customers/create` | body | — |
| Actualizar cliente | POST | `/customers/update` | body con `id` | — |
| Listar miembros | GET | `/members/list` | — | ✅ |
| Crear miembro | POST | `/members/create` | body | — |
| Actualizar miembro | POST | `/members/update` | body con `id` | — |
| Revocar miembro | POST | `/members/delete` | body con `id` | — |
| Listar vehículos | GET | `/vehicles/list` | query | ✅ |
| Obtener vehículo | GET | `/vehicles/get` | `?id=` | ✅ |
| Crear vehículo | POST | `/vehicles/create` | body | — |
| Actualizar vehículo | POST | `/vehicles/update` | body con `id` | — |
| Archivar vehículo | POST | `/vehicles/archive` | body con `id` | — |
| Listar auditoría | GET | `/audit/list` | query | ✅ |
| Pull de sync | GET | `/sync/pull` | `?since=&limit=` | ✅ |
| Status de sync | GET | `/sync/status` | — | ✅ |
| MCP gateway | POST | `/mcp/server` | JSON-RPC | — |

Reglas:

- El id nunca va en la ruta; va en query (`GET`) o body (`POST`).
- Listas y filtros van en query.
- El cliente añade el entorno: `/api/obd2-garage/vehicles/get/prd?id=…`.
- Nada de `PATCH` ni `DELETE` en la primera versión: `POST /…/update` y
  `POST /…/archive`/`/revoke`. Menos fricción con CORS y con `uFetch`.
- Todas las operaciones usan `access: 0`; auth dentro del handler (403).

Reglas:

- El id nunca va en la ruta; va en query (`GET`) o body (`POST`).
- Listas y filtros van en query.
- El cliente añade el entorno: `/api/obd2-garage/vehicles/get/prd?id=…`.
- Nada de `PATCH` ni `DELETE` en la primera versión: `POST /…/update` y
  `POST /…/archive`/`/revoke`. Menos fricción con CORS y con `uFetch`.

### 7.2 Cliente personal

`packages/ui/src/shop-link.js` cambia su cliente. La PWA personal es
cross-origin (GitHub Pages) y el preflight de la plataforma solo permite
`Content-Type` y `Authorization`, así que aquí **no** se usa `X-Garage-Token`:

```js
const API = (server) => `${server}/api/obd2-garage`;
const ENV = 'prd';

async function shopApi(server, garageToken, operation, { method = 'POST', query, body } = {}) {
  const qs = query ? `?${new URLSearchParams(query)}` : '';
  const res = await fetch(`${API(server)}${operation}/${ENV}${qs}`, {
    method,
    headers: {
      'content-type': 'application/json',
      // Personal: Bearer (única cabecera aceptada en preflight cross-origin).
      // La organización va implícita en el token de vínculo, no en X-Org-Id.
      ...(garageToken ? { authorization: `Bearer ${garageToken}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 403) throw new Error('GARAGE_AUTH_REQUIRED');
  return res.json();
}
```

Se actualizan las ~10 llamadas de la PWA personal (`/links/me`,
`/links/accept`, `/links/revoke`, `/recordings/create`, `/recordings/chunk`,
`/dtc-events/create`, `/anomalies/create`). No hay sobre ni dispatcher.

### 7.3 Cliente de taller

`apps/obd2-garage/static/app.js` cambia `api(path)` por `api(operation, opts)`
y actualiza las llamadas. Es mecánico: la mayoría son
`/vehicles/list`, `/vehicles/get`, `/vehicles/update`, `/book/…`,
`/sync/…`, `/diagnostics/…`.

La PWA de taller es mismo origen (`/garage/`), no hay preflight, así que usa
`X-Garage-Token` + `X-Org-Id`:

`apps/shop-server` expone las mismas operaciones mediante un adaptador HTTP
sobre `garage-core`, para que el taller autoalojado y los tests sigan
funcionando con el mismo contrato.

---

## 8. Transacciones

El endpoint es la unidad atómica. El wrapper del handler:

```js
const result = meta.transaction
  ? await db.transaction((tx) => handler({ ...ctx, db: tx }))
  : await handler({ ...ctx, db });
```

- `db.transaction` usa `sequelize.transaction` y pasa un `db` ligado a `tx`:
  todas las consultas dentro del handler llevan `{ transaction: tx }`.
- Si el handler lanza, `rollback`; si termina, `commit`.
- Las operaciones de lectura no abren transacción.
- Un handler no llama a otro endpoint para escribir. Si dos operaciones
  comparten lógica de escritura, esa lógica es una función de `garage-core`
  que se incrusta en ambos bundles; nunca un salto HTTP.
- El `db` se cierra en `finally` para no dejar pools abiertos.

Casos que obligan a `transaction: true`: crear/actualizar vehículo + auditoría
+ `change_log`; push de sync por lote; aceptar vínculo; crear adjunto +
metadatos; registrar mantenimiento + plan + recordatorio; purga por lotes.

---

## 9. MCP

### 9.1 Publicación

- Un endpoint se publica si `mcp.enabled = true`.
- `json_schema.in.schema` se convierte a Zod y se convierte en el
  `inputSchema` de la tool.
- `mcp.name`, `mcp.title`, `mcp.description`, `mcp.notes` y
  `mcp.operation_mode` alimentan nombre, descripción y anotaciones
  (`readOnlyHint`/`destructiveHint`).
- `json_schema.out` no se publica como `outputSchema` (la plataforma lo evita
  a propósito), pero se usa para documentación y ejemplos.
- El servidor MCP de la app es `POST /mcp/server` con `handler: 'MCP'`.

### 9.2 Auth MCP

El endpoint MCP es `access: 0`. La PoC confirmó que las cabeceras del cliente
MCP se reenvían a cada tool: `X-Garage-Token`, `X-Org-Id` y `Authorization`
llegan intactas al endpoint de operación. Por eso:

- Cliente MCP de taller / local: `X-Garage-Token` + `X-Org-Id`.
- Cliente MCP que prefiera Bearer: `Authorization: Bearer <garage-token>`.

Cada tool ejecuta su endpoint de operación, que valida el JWT y responde 403
si falla. Las tools de lectura se marcan `operation_mode: 'read'`; las de
escritura, `write` y `destructive` cuando corresponda.

### 9.3 Superficie v1 (solo lectura)

- `garage_health` — estado del servicio y esquema.
- `garage_vehicles_list` — vehículos de la organización.
- `garage_vehicles_get` — vehículo por id.
- `garage_orgs_list` — organizaciones del usuario.
- `garage_orgs_get` — organización activa de la sesión.
- `garage_locations_list` — ubicaciones de la organización.
- `garage_customers_list` — clientes de la organización.
- `garage_customers_get` — cliente por id.
- `garage_members_list` — miembros de la organización.
- `garage_audit_list` — eventos de auditoría.
- `garage_sync_pull` — cambios desde cursor seq.
- `garage_sync_status` — cursor, versión de esquema y hora del servidor.

Escritura (crear vehículo, registrar mantenimiento, aceptar vínculo) en una
fase posterior, con aprobación explícita del cliente MCP.

---

## 10. Base de datos

### 10.1 AppVars

| Variable | Tipo | Uso |
|---|---|---|
| `GARAGE_DB_URL` | string | JS: `new Sequelize(url)` |
| `GARAGE_DB` | JSON | SQL handler: `$_VAR_GARAGE_DB` |
| `GARAGE_JWT_KEY` | string ≥ 32 bytes | Firma HS256 |
| `GARAGE_JWT_TTL` | número | Segundos |
| `GARAGE_JOB_TOKEN` | string | Autoriza jobs e init |
| `GARAGE_BUILD` | string | Versión visible en `/health` |
| `GARAGE_PERSONAL_PWA_URL` | string | QR de emparejamiento |

El origen permitido para la PWA personal **no** es una AppVar: el CORS de la
plataforma se configura al desplegar (preflight global). Las AppVars no
pueden cambiar `Access-Control-Allow-Headers` por endpoint; ver §17.4.

### 10.2 Adaptador y esquema

- `?` → `$1..$n` para Postgres, fuera de literales y comentarios.
- `BLOB` → `BYTEA`; `strftime` → `to_char`; `INSERT OR IGNORE` →
  `ON CONFLICT DO NOTHING`; booleanos 0/1 → `BOOLEAN` con mapeo.
- Tests de paridad SQLite/Postgres sobre tablas y consultas clave.
- `db/init` aplica migraciones en transacción, una por una, y siembra planes
  y catálogos globales con UUID fijos. Segunda llamada devuelve `applied: []`.

---

## 11. Provisioning y estáticos

### 11.1 Backup JSON

`backup/garage.app.json` incluye app, vars (placeholders), endpoints
(con `code`, `custom_data`, `json_schema`, `mcp`, `cors`), tasks y el
servidor MCP. UUIDs fijos → restauración idempotente.

### 11.2 Instalador CLI

```
node apps/obd2-garage/installer/install.mjs \
  --server https://taller.ejemplo.com \
  --user admin --password *** \
  --backup backup/garage.app.json \
  --garage-db-url postgres://… \
  --garage-db-config '{"database":…}' \
  --jwt-key auto --job-token auto
```

Pasos: login de plataforma → `POST /app/backup/prd` → `POST /app/var/prd`
para secretos → `POST /api/obd2-garage/db/init/prd` → `GET /health/prd`.

### 11.3 `www/`

- `www/index.html`: landing de Garage (reemplaza la original).
- `www/garage/`: PWA de taller con rutas relativas y `scope` `/garage/`.
- `www/garage/vendor/shop-core/`: módulos puros.
- No se toca `www/openfusionapi/`.

---

## 12. Versión

- `apps/pwa/build.mjs` ya inyecta `<meta name="app-version">` y versiona el SW.
- Añadir `npm run pwa:release -- --bump patch|minor|major`: sube
  `apps/pwa/package.json`, ejecuta el build, escribe `dist/version.json` y
  verifica la meta.
- CI: si cambian `apps/pwa/src` o `packages/ui/src` y no cambió la versión,
  falla.
- La PWA de taller muestra `GARAGE_BUILD` desde `/health`.

---

## 13. Docker y Heroku (IMPLEMENTADO 2026-12-26)

### 13.1 Docker

`Dockerfile` multi-stage:

1. **platform-builder**: clona `rdsslab/OpenFusionAPI` **sin ref fijada**
   (`git clone --depth 1`, siempre la última versión), `npm install
   --include=dev`, `npm update` (florece las deps git) y `npm run build`
   (SvelteKit estático → `www/`).
2. **app-builder**: `npm ci` del monorepo, `npm run build -w
   @obd2/garage-admin` (PWA Svelte → `apps/garage-admin/build`) y
   `node apps/obd2-garage/src/build.mjs` (backup de app).
3. **runtime**: Node 22 + Chromium/ffmpeg; copia la plataforma, el overlay
   estático (`www/garage-admin/`, landing `www/index.html`) y el instalador.

`docker/entrypoint.sh` (con `GARAGE_BOOTSTRAP=1`) regenera el backup con las
AppVars del entorno, lo restaura y aplica `db/init` (+ seed demo si
`GARAGE_SEED_DEMO=true`) antes de arrancar `node server/index.js`.

`docker-compose.yml`: dos contenedores PostgreSQL (`postgres-platform`,
`postgres-garage`) y el servicio `app` en el puerto 8787.

Variables: `DATABASE_URL`, `GARAGE_DB_URL`, `JWT_KEY`, `GARAGE_JWT_KEY`,
`GARAGE_JOB_TOKEN`, `PUBLIC_API_SERVER_HOST`, `PORT`, `OFAPI_ADMIN_USER`,
`OFAPI_ADMIN_PASSWORD`, `GARAGE_SEED_DEMO`, `MAX_FILE_SIZE_UPLOAD`.

### 13.2 Heroku

- `heroku.yml`: mismo Dockerfile, `run: web: node server/index.js` y
  `release: bash scripts/heroku-release.sh`.
- `app.json`: dos addons (`DATABASE`, `GARAGE_DATABASE`) y todas las config
  vars de Garage con generadores de secretos.
- El release regenera el backup con las config vars del dyno y lo restaura
  (idempotente); también puede lanzarse a mano:
  `heroku run bash scripts/heroku-release.sh -a mi-taller`.

Runbook completo: [docs/OPERATIONS.md](OPERATIONS.md).

---

## 14. Fases y aceptación

### Fase 0 — PoC (bloqueante) — **VERIFICADA 2026-12-07**

Instancia: `OpenFusionAPI` en `:3100` (SQLite) + Postgres `garage` separado.

- [x] Sonda JS: `sequelize`, `crypto`, `uuid`, `jwt`, `uFetchAutoEnv`,
      `$_EXCEPTION_`, `$_APP_VARS_`, `Buffer`, `fetch` disponibles;
      `process`/`require` indefinidos. `codeGeneration.strings=false`.
- [x] Endpoint JS público `/probe/echo` con `request.query`/`body`/headers.
- [x] Endpoint JS `/probe/tx`: la segunda inserción falla → rollback
      (`count_after_failed_tx: 0`); transacción buena → commit (1).
- [x] Endpoint SQL público con `custom_data: "$_VAR_GARAGE_DB"`: binding
      `:n` correcto y `current_database() = garage`.
- [x] `X-Garage-Token` **no** dispara el rate limiter (6 tokens inválidos y
      luego un Bearer válido sigue en 200). **Pero** un 401 con
      `Authorization` inválido sí cuenta y bloquea incluso endpoints públicos;
      por eso Garage responde 403.
- [x] `www/garage/` servido en `/garage/`; `/` y `/openfusionapi/` siguen 200.
- [x] Backup/restore dos veces: 11 endpoints / 5 vars, sin duplicados y un
      solo `mcp.name`.
- [x] `db/init` idempotente: `applied:["001_init","002_index"]` y luego
      `applied:[]`.
- [x] MCP `initialize`, `tools/list` (tool publicada con schema y
      `readOnlyHint`) y `tools/call`; cabeceras reenviadas al endpoint.
- [x] CORS: preflight solo permite `Content-Type, Authorization`; un
      `x-garage-token`/`x-org-id` cross-origin **no** está permitido. La
      personal usa `Authorization`.
- [x] Compilación de `code`: 277 KB cold 61 ms / warm 5 ms; 6,6 KB cold
      219 ms (incluye warmup de BD); backup realista ≪ 1 MB.

### Fase 1 — `garage-core`

- [ ] Extraer schema, db, auth, errors, data y operations de shop-server.
- [ ] Adaptador Postgres + tests de paridad SQLite/Postgres.
- [ ] Esquema v10 portable; `db/init` desde cero.
- [ ] `apps/shop-server` como adaptador sobre `garage-core`; suite en verde.

### Fase 2 — Operaciones y build

- [ ] Registro de operaciones con meta/schema/mcp/roles.
- [ ] Build esbuild → `garage.app.json`.
- [ ] Auth (`Authorization: Bearer` personal / `X-Garage-Token` taller),
      org (`X-Org-Id` taller / derivada del vínculo personal), roles y
      auditoría; errores de auth siempre 403.
- [ ] Operaciones de vehículos, libro, sync, vínculos, diagnósticos,
      adjuntos, planes y notificaciones.
- [ ] Clientes personal y taller adaptados.

### Fase 3 — MCP

- [ ] Servidor `POST /mcp/server`.
- [ ] Tools de lectura v1 con schemas validados.
- [ ] Anotaciones `read`/`write` y pruebas de contrato.
- [ ] Escritura MCP en fase posterior.

### Fase 4 — Jobs, despliegue y assets

- [ ] Jobs con token propio y tasks en el backup.
- [ ] Instalador CLI end-to-end.
- [ ] `www/` overlay.
- [ ] Dockerfile multi-stage y compose con dos bases.
- [ ] Manifiesto Heroku.
- [ ] Bump automático de la PWA personal.

### Fase 5 — Verificación

- [ ] `/`, `/garage/`, `/openfusionapi/`.
- [ ] Login, CRUD, sync y vínculos por operación.
- [ ] `/health` con `schema` y `build`.
- [ ] Suite completa y pruebas de carga.
- [ ] Actualizar `ARQUITECTURA_SAAS.md` y `ESTADO_Y_PASOS.md`.

---

## 15. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Duplicación de código en el backup | `garage-core` + tree-shaking; medir < 5 MB; fallback: endpoint-servicio por dominio solo para helpers puros |
| Tamaño de `code` por endpoint | Módulos por entidad; límite de 150 KB en build |
| Transacción partida | Regla dura: una operación = un endpoint = una transacción; sin llamadas de escritura entre endpoints |
| Auth de Garage interfiere con la plataforma | Errores de auth siempre **403**; `access: 0`; personal usa `Authorization`, taller `X-Garage-Token` |
| CORS cross-origin (PWA personal) | Preflight global solo permite `Content-Type, Authorization`; la personal usa `Bearer`. `cors.allowedHeaders` por endpoint no cambia el preflight |
| Lockout de plataforma por 401 | El rate limiter bloquea la IP (también endpoints públicos) tras 5×401 con credenciales; Garage nunca responde 401 |
| SQL handler sin auth propia | Solo público o `access > 0`; guardrail en build |
| Schemas MCP rechazados | Validar con `validate_json_schema_for_mcp`; keywords simples |
| Rate limit de loopback por MCP | Las cabeceras del cliente MCP se reenvían por tool (verificado); un token inválido en `Authorization` cuenta, en `X-Garage-Token` no |
| Pool por request | `pool.max: 2`, `close()` en `finally`, medir conexiones |
| Rutas con id | Ids en query/body; cliente adaptado |
| Pérdida de observabilidad | Un endpoint por operación: métricas y logs por ruta |

---

## 16. Checklist de verificación en instancia real

```bash
# 1. Assets
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:3000/
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:3000/garage/
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:3000/openfusionapi/

# 2. Restaurar la app (idempotente)
curl -sS -X POST http://localhost:3000/api/system/app/backup/prd \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  --data @apps/obd2-garage/backup/garage.app.json

# 3. Base
curl -sS -X POST http://localhost:3000/api/obd2-garage/db/init/prd \
  -H "X-Garage-Job-Token: $GARAGE_JOB_TOKEN"

# 4. Salud
curl -sS http://localhost:3000/api/obd2-garage/health/prd

# 5. Operación de lectura
curl -sS 'http://localhost:3000/api/obd2-garage/vehicles/list/prd?limit=10' \
  -H "X-Garage-Token: $GARAGE_TOKEN" \
  -H "X-Org-Id: $ORG_ID"

# 6. Operación transaccional
curl -sS -X POST http://localhost:3000/api/obd2-garage/vehicles/create/prd \
  -H 'content-type: application/json' \
  -H "X-Garage-Token: $GARAGE_TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  -d '{"plate":"TEST-001","make":"Demo","model":"Demo"}'

# 7. Misma operación desde la PWA personal (cross-origin: Bearer)
curl -sS 'http://localhost:3000/api/obd2-garage/vehicles/list/prd?limit=10' \
  -H "Authorization: Bearer $PERSONAL_LINK_TOKEN"
```

Criterio de cierre: los comandos responden 2xx/`ok`, la segunda ejecución
de (2) y (3) deja el mismo estado y el `vehicle.create` es atómico (si falla
la auditoría, no queda vehículo). Un token inválido en (5)/(7) responde 403,
nunca 401.

---

## 17. Resultados medidos de la Fase 0 (2026-12-07)

Instancia desechable: segunda `OpenFusionAPI` en `127.0.0.1:3100` con
`DATABASE_URL=sqlite:/tmp/opencode/ofapi-poc.sqlite`; base Garage separada
`garage` en el Postgres de Docker (`ofapi_pg`). La instancia viva `:3000` no
se tocó.

### 17.1 Sandbox de handlers JS

Disponibles: `sequelize` (con `Sequelize`), `crypto`, `uuid`, `jwt`,
`uFetchAutoEnv`, `$_EXCEPTION_`, `$_APP_VARS_`, `$_ENV_`, `Buffer`, `fetch`,
`setTimeout`. No disponibles: `process`, `require`, `eval` ni `import`
dinámico. Conclusión: el bundle de cada operación debe ser autocontenido.

### 17.2 Transacciones y SQL

- `db.transaction` sobre una `Sequelize` nueva por request: rollback real
  (`count_after_failed_tx: 0`) y commit real (`count_after_good_tx: 1`).
- Handler `SQL` con `custom_data: "$_VAR_GARAGE_DB"` resuelve la AppVar JSON,
  hace binding de `:n` y reporta `current_database() = garage`.
- `close()` en `finally` deja el pool cerrado.

### 17.3 Autorización y rate limiter (lo que cambió el diseño)

| Escenario | Resultado |
|---|---|
| 6× inválido en `X-Garage-Token` | 401, **no** cuenta para lockout; un Bearer válido sigue en 200 |
| 10× 401 **sin** credenciales | No cuenta; endpoints públicos siguen 200 |
| 5× 401 con `Authorization: Bearer` inválido | 429 con `Retry-After`; **bloquea también endpoints públicos** de esa IP |
| 10× 403 con `Authorization` inválido | **No** dispara lockout; público sigue 200 |

Decisión: la autenticación de Garage responde siempre **403**. La PWA
personal debe usar `Authorization` (CORS) y por eso el 403 es obligatorio
para no auto-bloquear al usuario.

### 17.4 CORS

Preflight `OPTIONS` responde `Access-Control-Allow-Headers: Content-Type,
Authorization` y `Allow-Methods` sin `PATCH`. `cors.allowedHeaders` del
endpoint **no** modifica el preflight; solo reescribe `Allow-Origin` y
`Allow-Credentials` en la respuesta real. Por eso:

- Personal (cross-origin): `Authorization: Bearer` + `POST`/`GET`.
- Taller (mismo origen): `X-Garage-Token` + `X-Org-Id`, sin preflight.

### 17.5 Provisioning, MCP y assets

- `POST /api/system/app/backup/prd` restaura el backup dos veces sin
  duplicados (11 endpoints, 5 vars, un solo `mcp.name`).
- `db/init` idempotente: `applied:["001_init","002_index"]` → `applied:[]`.
- MCP: `initialize`, `tools/list` y `tools/call` funcionan; la tool publica
  schema y `readOnlyHint`; `X-Garage-Token`, `X-Org-Id` y `Authorization`
  llegan al endpoint interno.
- `www/garage/index.html` se sirve en `/garage/` sin tocar el servidor.
- Rutas exactas: `/dev` → 404, segmento extra → 404, `/PRD` → 200.

### 17.6 Rendimiento y tamaño

- `code` de 277 KB: compilación cold 61 ms, warm 4,9 ms.
- `code` de 6,6 KB: cold 219 ms (incluye warmup de BD), warm 167 ms.
- Backup de 11 endpoints: 292 KB, de los cuales 282 KB eran `code`
  (uno de prueba de 277 KB). Un backup realista queda muy por debajo de 1 MB.

### 17.7 Pendiente antes de Fase 1

- Repetir el preflight con el origen real de GitHub Pages y el dominio final
  del taller (hoy probado con `localhost` y `https://rdsslab.github.io`).
- Confirmar el límite real de `code` por endpoint en la UI/BD de la versión
  fijada (la PoC llegó a 277 KB sin rechazo).
- Medir el coste de `new Sequelize` por request bajo carga concurrente
  (`pool.max: 2`) antes de fijar el plan de conexiones.

---

## 18. Empaquetado y extremo a extremo (2026-12-08)

Verificación sobre la misma instancia desechable `:3100`
(`DATABASE_URL=sqlite:/tmp/opencode/ofapi-garage-test.sqlite`) y la base
`garage` de Postgres en Docker. La instancia viva `:3000` no se tocó.

### 18.1 Build

`node apps/obd2-garage/src/build.mjs` genera `dist/garage.app.json` a partir de
`apps/obd2-garage/src/operations.mjs`:

- 8 endpoints (`health`, `db/init`, `auth/register`, `auth/login`,
  `vehicles/create`, `vehicles/list`, `vehicles/get`, `mcp/server`).
- 275,1 KB de `code` en total (6,5–59,4 KB por operación); el gateway MCP va
  con `code` vacío y `handler: MCP`.
- Cada handler JS es un bundle esbuild `iife` autocontenido (`__garage_op`),
  con `node:crypto` resuelto a un shim que usa el `crypto` del sandbox. Sin
  `eval`, sin imports en runtime.
- Wrapper común: llama al export del bundle, asigna `$_RETURN_DATA_` en éxito
  y traduce `HttpError`/`ValidationError` a `$_EXCEPTION_` con
  `statusCode` + `data.public.code`/`data.public.fields`.
- Ids estables por nombre (SHA-256 → UUID v5-like): reinstalar actualiza por
  `idendpoint`/`idapp` en vez de duplicar.
- `vitest`-free: `apps/obd2-garage/tests/build.test.js` (4 tests) valida app,
  variables, ids únicos, bundle por operación y superficie MCP. Suite completa
  en verde: **256 tests** (core 43, garage-core 7, shop-core 44, UI 103,
  garage 4, shop-server 55).

### 18.2 Restore idempotente

`POST /api/system/app/backup/prd` (bearer de plataforma) acepta el backup y
responde 200 con 8 endpoints y 6 AppVars. Un segundo restore deja el mismo
`idapp` y los mismos conteos en SQLite (`ofapi_endpoint` 8,
`ofapi_appvars` 6), sin filas nuevas ni duplicados de `mcp.name`.

### 18.3 Operaciones verificadas por HTTP

Con `BASE=http://127.0.0.1:3100/api/obd2-garage` y sufijo `/prd`:

| Operación | Resultado |
|---|---|
| `GET /health` | 200 `{ok:true, schema:9, database:"ok", build:"1.0.0"}` |
| `POST /db/init` sin token | 403 `GARAGE_JOB_FORBIDDEN` |
| `POST /db/init` con `X-Garage-Job-Token` | 200 `{ok:true, schema:9}` |
| `POST /auth/register` | 200 token + org + membership `owner` |
| `POST /auth/login` | 200 token; contraseña mala 403 `GARAGE_AUTH_INVALID` |
| `POST /vehicles/create` (Bearer + `X-Org-Id`) | 200, matrícula normalizada `FLOW-001` |
| `GET /vehicles/list` (`X-Garage-Token`) | 200 `items`/`total` |
| `GET /vehicles/list?q=civic` | 200, búsqueda por texto |
| `GET /vehicles/get?id=` | 200 vehículo |
| `GET /vehicles/list` sin token | 403 `GARAGE_AUTH_REQUIRED` |
| `X-Org-Id` ajeno | 403 `GARAGE_FORBIDDEN` |
| sin `X-Org-Id` con una membresía | 200 (resuelve la única) |
| Bearer inválido ×8 | 403, **sin** 429 (no dispara lockout) |

Se aceptan las dos cabeceras de sesión: `Authorization: Bearer <token>`
(PWA personal, cross-origin) y `X-Garage-Token` (PWA de taller, mismo
origen). La organización se toma de `X-Org-Id` o de la membresía única.

### 18.4 Efectos en la base del taller

Tras el flujo HTTP, en Postgres `garage`: `app_user` 5, `organization` 5,
`vehicle` 3, `audit_event` 8, `change_log` 3. Cada alta deja
`audit_event` (`org.create`, `vehicle.create`, actor y entidad) y una fila
`change_log` por organización con `seq` que arranca en 1 para sync.

### 18.5 MCP

`initialize` responde 200. `tools/list` publica las tools de Garage **solo de
lectura** —`garage_health`, `garage_vehicles_get`, `garage_vehicles_list`—
junto a las tools de plataforma. `tools/call` reenvía `Authorization`,
`X-Garage-Token` y `X-Org-Id` al endpoint interno y devuelve
`isError:true` cuando el endpoint responde 403 sin sesión.

### 18.6 CORS

Preflight desde `Origin: https://rdsslab.github.io` con
`Access-Control-Request-Headers: authorization,x-org-id` responde 204 y
`access-control-allow-origin: https://rdsslab.github.io` +
`access-control-allow-headers: Content-Type, Authorization`. El
`allowedHeaders` del endpoint sigue sin reescribir el preflight (ver §17.4);
por eso el taller usa `X-Garage-Token` en mismo origen y la PWA personal usa
`Authorization`.

### 18.7 Validación del bundle fuera de la plataforma

El backup generado también se ejecutó en un `vm` de Node con
`sequelize`/Postgres reales (no solo vía HTTP): `health`, `register`,
`login`, `create`, `list`, `get` y la ruta 403 sin token se comportan igual.
Esto confirma que el bundle no depende de globals que solo existan en la
instancia de prueba.

### 18.8 Pendiente de esta fase

- Ampliar operaciones: `orgs`/`locations`/`customers`/`book`/`sync`/`links`/`diagnostics` y endpoints de job-token. (COMPLETADO)
- ~~Instalador CLI que haga el restore y llame `db/init` de forma idempotente.~~
  **(HECHO 2026-12-26)** `apps/obd2-garage/src/install.mjs` +
  `docker/entrypoint.sh` + `scripts/heroku-release.sh`.
- ~~`www/index.html` (landing Garage) y `www/garage/` (PWA de taller) en el
  overlay estático.~~ **(HECHO 2026-12-26)** landing en `docker/www/index.html`
  y PWA Svelte en `www/garage-admin/` (antes `/garage/`).
- ~~Retirar el andamiaje antiguo de `apps/obd2-garage`.~~ **(HECHO 2026-12-26)**
  borrados `index.js`, `handlers/`, `models/`, `jobs/`, `config/` y `static/`;
  también se eliminó `apps/shop-server` y todas sus referencias.
- ~~Implementar `sync/push`.~~ **(HECHO)** está en el dominio portado y cubierto
  por `packages/garage-core/test/app/sync.test.js` (11 pruebas).
- **Hecho (manual, 2026-12-26)**: e2e contra el stack Docker real
  (`docker compose up --build`, 2 Postgres): `GET /api/obd2-garage/health/prd`
  200, `/openfusionapi/` 200, `/garage-admin/` 200, login seed
  (`demo@taller.local` / `Taller2026!`), listar/crear vehículo, métricas/timeline,
  `sync/pull` y `sync/push` (validación), MCP `tools/list` (43 tools) en
  `/api/obd2-garage/mcp/server/prd`. Fixes aplicados durante la verificación:
  `BUILD_DB=true` para bootstrap de plataforma, login de instalador por HTTP
  Basic, copia de `@esbuild`/`@obd2` al runtime, corrección de
  `await db.prepare(...).all().map(...)` en el dominio async, `X-Garage-Token`
  aceptado por `bearerToken`, y sustitución de `:params` en `runtime/route.js`.
- **Pendiente**: automatizar esta verificación con Playwright (flujo completo UI).

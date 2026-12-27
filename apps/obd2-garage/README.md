# OBD2 Garage — App de OpenFusionAPI

App **obd2-garage** para [OpenFusionAPI](https://github.com/rdsslab/OpenFusionAPI):
el backend del taller como endpoints nativos (un endpoint por operación, sin
dispatcher RPC y sin cambios en el core de la plataforma).

## Qué hay aquí

```
apps/obd2-garage/
├── src/
│   ├── gen-operations.mjs   genera packages/garage-core/src/operations/garage.js
│   │                        (un export por ruta del dominio) y dist/routes.generated.json
│   ├── gen-manifest.mjs     genera src/operations.mjs (manifiesto de endpoints)
│   ├── build.mjs            bundlea cada operación con esbuild → dist/garage.app.json
│   ├── wrapper.mjs          envoltorio del contrato del sandbox ($_RETURN_DATA_/$_EXCEPTION_)
│   ├── install.mjs          instalador idempotente (restore + db/init + seed)
│   └── operations.mjs       manifiesto GENERADO: 96 endpoints + MCP
├── dist/                    generado (no se commitea): garage.app.json, rutas, AppVars
└── tests/                   build.test.js y sandbox.test.js (VM que imita el sandbox)
```

La **lógica de negocio** vive en `packages/garage-core/src/app/` (dominio
compartido, portado del primer corte autoalojado y probado con 54 pruebas en
`packages/garage-core/test/app/`). Los archivos generados NO se editan a mano:

```bash
npm run garage:gen     # regenera exports + manifiesto desde la tabla de rutas
npm run garage:build   # empaqueta dist/garage.app.json
```

## Despliegue

```bash
# Local (Docker): plataforma + 2 Postgres + PWA + instalador
docker compose up --build

# A mano: generar el backup con tus AppVars y restaurarlo
GARAGE_DB_URL=postgres://… GARAGE_JWT_KEY=… GARAGE_JOB_TOKEN=… \
  node src/build.mjs
OFAPI_BASE_URL=http://127.0.0.1:3000 \
OFAPI_ADMIN_USER=admin OFAPI_ADMIN_PASSWORD=… \
GARAGE_JOB_TOKEN=… node src/install.mjs --seed
```

Rutas servidas por la plataforma:

| Ruta | Contenido |
|---|---|
| `/` | landing de Garage (`docker/www/index.html`) |
| `/garage-admin/` | PWA del taller (Svelte) |
| `/openfusionapi/` | consola de administración de OpenFusionAPI |
| `/api/obd2-garage/<recurso>/prd` | 96 endpoints + `POST /mcp/server/prd` |

## AppVars

| AppVar | Uso |
|---|---|
| `$_VAR_GARAGE_DB_URL` | PostgreSQL **exclusivo** del taller |
| `$_VAR_GARAGE_JWT_KEY` | firma de los tokens de sesión de Garage |
| `$_VAR_GARAGE_JOB_TOKEN` | protege `db/init`, `seed/demo` y tareas |
| `$_VAR_GARAGE_JWT_TTL` | duración del token de sesión (s) |
| `$_VAR_GARAGE_BUILD` | versión visible |
| `$_VAR_GARAGE_PERSONAL_PWA_URL` | PWA personal (enlaces de emparejamiento) |
| `$_VAR_GARAGE_ALLOW_REGISTRATION` | registro público de talleres |
| `$_VAR_GARAGE_SEED_DEMO` | seed demo en `db/init` |
| `$_VAR_GARAGE_APP_BASE_URL` | URL pública (correos/checkout) |
| `$_VAR_GARAGE_CORS_ORIGINS` | orígenes CORS adicionales |
| `$_VAR_GARAGE_SMTP_*` | SMTP global de notificaciones |

## Notas de diseño

- **Acceso `0`**: la plataforma no autentica; Garage sí, dentro del handler
  (403, nunca 401, para no disparar el lockout global).
- **Un bundle por endpoint** (~174 KB minificado, incluye el dominio
  compartido); el techo del build está en 260 KB.
- **Seed demo** (`seed/demo`, idempotente): organización `Taller Demo` con
  `demo@taller.local` / `Taller2026!`, 2 sedes, 4 miembros, 4 clientes,
  4 vehículos, combustible, gastos, planes, mantenimientos, DTC, anomalías,
  recordatorios, suscripción y notificación.
- **Stripe**: `billing/checkout` responde `501 STRIPE_UNAVAILABLE` porque el
  sandbox no expone el módulo; planes y suscripción funcionan en modo local.

# Arquitectura del producto OBD2 Garage

Estado: **Fase 3 completada (tag `v0.3.0-fase3`); Fase 4 en curso (4.1 diagnóstico, 4.2 subida desde la PWA personal y 4.3 adjuntos, esquema v6)**.
Este documento es la fuente de verdad para el esquema de datos, el contrato de
sincronización, la retención y el catálogo de endpoints del servidor. Cualquier
cambio de alcance se anota aquí antes de implementarlo.

---

## 1. Resumen

OBD2 Garage tiene tres piezas:

| Pieza | Dónde vive | Datos | Cuenta |
|---|---|---|---|
| **PWA personal** | GitHub Pages (`/obd2-garage/`) | Solo en el teléfono (IndexedDB + localStorage) | No |
| **PWA taller** | Servidor del taller (self-hosted) u otro dominio propio. **Nunca en GitHub Pages** | Servidor central del taller | Sí |
| **CLI** | Máquina del técnico | Local / exportaciones | No |
| **ESP32** | Experimental, congelado | — | — |

La PWA personal es gratuita y **nunca habla con un servidor** salvo que el
usuario la empareje voluntariamente con un taller. La PWA de taller es el
producto SaaS: multitenante, con talleres individuales y cadenas con varias
ubicaciones que comparten historial.

El backend es **OpenFusionAPI** (GUI Svelte + API) o **libOpenFusionAPI** (sin
GUI), con una aplicación `obd2-garage` y tablas de negocio propias. La base de
datos del SaaS es **PostgreSQL**; SQLite queda para desarrollo y autoalojamiento.

---

## 2. Decisiones cerradas

1. Cadena (`organization`) → ubicación (`location`) → membresía (`membership`).
   El vehículo pertenece a la organización; una cadena comparte historial entre
   sus ubicaciones.
2. Cualquier técnico de la misma cadena puede ver y editar los datos de
   cualquier ubicación de esa cadena.
3. El cliente puede emparejar su PWA con un taller y autorizar qué sube: todo
   (combustible, gastos, mantenimiento, DTC, grabaciones) o solo una parte.
   Al desvincularse conserva su copia local y el servidor deja de recibir datos.
4. La PWA de taller funciona sin conexión y sincroniza después.
5. Base de datos SaaS: PostgreSQL. Fotos de factura en la base de datos, en una
   columna binaria portable entre motores.
6. Correo configurable por variables de entorno (Gmail por defecto, cualquier
   SMTP en producción).
7. Planes de pago desde el inicio, con un plan gratuito limitado.
8. Unidades por defecto en Ecuador: **USD, galones, km**. Se admiten km/mi,
   L/gal US/gal UK, km/L, L/100 km y MPG US/UK.
9. Retención personal: 15 días de captura, prorrogables +15 días con aviso.
   Anomalías/DTC: 12 meses con 1 hora de buffer crudo previo.
10. Taller: conserva todo; la purga es manual por fechas, solo administrador y
    auditada.
11. Grabaciones en bloques de 5–10 minutos o N registros, con parada manual.
12. Autenticación, correo, tareas programadas, logs y administración los aporta
    OpenFusionAPI. El dominio (tenencia, auditoría de negocio, sincronización)
    lo construimos nosotros.

---

## 3. Multitenencia y permisos

### 3.1 Jerarquía

```
organization (cadena / tenant)
  ├── location (taller / sucursal)
  ├── membership (usuario de OpenFusionAPI + rol)
  ├── customer (propietario del vehículo)
  └── vehicle (pertenece a la organización)
        ├── fuel_entry, expense, maintenance_*
        ├── dtc_event, anomaly, recording, attachment
        └── vehicle_link (emparejamiento con una PWA personal)
```

- `organization` es el límite de aislamiento. Todas las tablas de negocio llevan
  `org_id`.
- `location` sirve para operación y reportes. No aísla datos: un técnico de la
  cadena ve todos los vehículos de la organización.
- El vehículo guarda `home_location_id` (dónde se dio de alta) para reportes,
  no como restricción de acceso.
- Un usuario puede pertenecer a varias organizaciones. El servidor resuelve la
  organización activa desde la membresía y, si hay varias, desde una cabecera
  `X-Org-Id` **validada**; nunca desde el cuerpo de la petición.

### 3.2 Roles

| Rol | Alcance |
|---|---|
| `owner` | Todo, facturación, borrar organización, purga. |
| `admin` | Todo lo de negocio, miembros, catálogos, purga por fechas. |
| `technician` | Vehículos de la organización, diagnósticos, combustible y mantenimiento. Edita/borra solo los costos que él creó. |
| `reception` | Consulta y alta de vehículos/clientes; no edita costos ni borra. |
| `customer` | Solo sus vehículos vinculados; sube datos y consulta su historial. |

Reglas transversales:

- Editar o borrar un costo (`fuel_entry`, `expense`, `maintenance_record`) solo
  puede hacerlo su autor (`created_by`) o un `admin`/`owner`.
- Toda mutación escribe `audit_event` con `before`/`after`. Esto incluye costos,
  cambios de estado, emparejamientos y purgas.
- La purga por fechas exige rol `admin`/`owner`, confirmación explícita y queda
  auditada con el rango borrado y el número de filas.
- El aislamiento se implementa en un **módulo único de acceso a datos**: recibe
  el actor, resuelve `org_id` desde la membresía y añade el filtro a toda
  consulta. No hay RLS en la plataforma; por eso son obligatorios los tests
  cruzados entre organizaciones.

### 3.3 Planes (propuesta provisional)

Los planes se cobran **por organización**, no por ubicación. Una cadena paga
según ubicaciones, usuarios, vehículos y almacenamiento. Cifras pendientes de
validación comercial; la estructura de datos y la enforcement se implementan
igual.

| Plan | Ubicaciones | Usuarios | Vehículos | Adjuntos | Correos/mes | Precio sugerido |
|---|---:|---:|---:|---:|---:|---:|
| Free | 1 | 2 | 15 | 200 MB | 50 | USD 0 |
| Starter | 1 | 5 | 50 | 5 GB | 500 | USD 19/mes |
| Pro | 3 | 15 | 200 | 25 GB | 2.000 | USD 49/mes |
| Business | 10 | 50 | 1.000 | 100 GB | 10.000 | USD 129/mes |
| Enterprise | a medida | a medida | a medida | a medida | a medida | contacto |

- El plan Free tiene historial completo mientras el vehículo esté activo, pero
  límites de usuarios/vehículos/almacenamiento y sin correo masivo.
- La facturación se abstrae en un `billing_provider` (Stripe primero; Payphone,
  Kushki o Datafast como adaptadores locales si se confirman).
- El servidor guarda `plan`, `subscription` y `usage_counter`. La enforcement
  se hace en el módulo de límites, no en cada endpoint por separado.
- Proveedor de pago, precios finales y política de prueba siguen **pendientes**;
  no bloquean el esquema.

---

## 4. Modelo de datos lógico

Tipos portables entre SQLite, PostgreSQL, MySQL y SQL Server:

- IDs: `VARCHAR(36)` con UUID v7 generado en el cliente (ordenable por tiempo).
- Fechas: `TIMESTAMP` en UTC. La zona horaria del taller se aplica al mostrar y
  al programar correos.
- Dinero: `BIGINT` en **centavos** + `CHAR(3)` de moneda. Nunca `float`.
- Distancia: `BIGINT` en **metros**. Volumen: `BIGINT` en **mililitros**.
- Booleanos: `BOOLEAN`.
- JSON: tipo JSON nativo cuando exista; si no, `TEXT` con validación en el
  módulo de datos.
- Borrado lógico: `deleted_at` + tombstone en la sincronización.
- Concurrencia: `rev INTEGER` que incrementa el servidor en cada escritura.

### 4.1 Tenencia y usuarios

```sql
organization (
  id, name, slug, plan_code, status, timezone, currency CHAR(3),
  units_json, settings_json, trial_ends_at, created_at, updated_at, deleted_at
)

location (
  id, org_id, name, address, phone, timezone, active,
  created_at, updated_at, deleted_at
)

membership (
  id, org_id, user_id, role, home_location_id, status,
  created_at, updated_at, deleted_at
  UNIQUE (org_id, user_id)
)

customer (
  id, org_id, name, phone, email, user_id NULL, notes,
  created_at, updated_at, deleted_at
)

audit_event (
  id, org_id, actor_user_id, actor_role, action, entity, entity_id,
  before_json, after_json, ip, user_agent, created_at
  INDEX (org_id, created_at), INDEX (entity, entity_id)
)
```

`user_id` referencia `ofapi_user.iduser`. La autenticación la sigue haciendo
OpenFusionAPI; `membership` añade el rol de negocio.

En el primer corte autoalojado (`apps/shop-server`) no hay OpenFusionAPI, así
que existe una tabla `app_user (id, email, password_hash, name)` con scrypt y
JWT HS256 propios. Al portar a OpenFusionAPI la tabla se conserva como caché
de perfiles y el login pasa a delegar; los `id` de usuario son UUID v7 y no
cambian.

### 4.2 Vehículos y emparejamiento

```sql
vehicle (
  id, org_id, home_location_id, customer_id,
  vin, plate, make, model, year, engine, color,
  fuel_type_id, tank_capacity_ml, odometer_initial_m,
  odometer_current_m, currency, units_json,
  status ('active'|'archived'), notes,
  created_by, created_at, updated_at, deleted_at
  INDEX (org_id, updated_at)
)
-- El VIN no se declara UNIQUE en el esquema lógico porque los índices
-- parciales no son portables entre motores. La unicidad por organización se
-- valida en el módulo de datos, ignorando VIN vacíos.

vehicle_link (
  id, org_id, vehicle_id, customer_user_id,
  code_hash, permissions_json, status ('pending'|'active'|'revoked'),
  created_by, accepted_at, revoked_at, created_at
)
```

`permissions_json` guarda el consentimiento granular:

```json
{
  "fuel": true,
  "expenses": true,
  "maintenance": true,
  "dtc": true,
  "recordings": true,
  "attachments": false
}
```

El cliente puede cambiar los permisos o revocar el vínculo. Al revocar, el
servidor deja de aceptar escrituras de ese dispositivo para ese vehículo y el
cliente conserva su copia local.

### 4.3 Catálogos

```sql
fuel_type (
  id, org_id NULL, code, name, category, sort, active, created_at, updated_at
  -- org_id NULL = catálogo global; org_id = override del taller
)

maintenance_type (
  id, org_id NULL, code, name,
  category ('preventive'|'corrective'|'routine'), sort, active,
  created_at, updated_at
)
```

Valores iniciales de combustible: `gasoline`, `diesel`, `glp`, `gnv`,
`electric`, `hybrid`, `e85`. El usuario y el taller pueden añadir, renombrar y
desactivar. Los valores antiguos `type1`/`type2`/`type3` se migran a `gasoline`
y se conserva el valor original en `legacy_json`.

### 4.4 Combustible y gastos

```sql
fuel_entry (
  id, org_id, vehicle_id, filled_at, odometer_m,
  volume_ml, total_cents, currency, fuel_type_id,
  is_full, station, notes, attachment_id,
  created_by, created_at, updated_at, deleted_at
  INDEX (vehicle_id, filled_at), INDEX (org_id, updated_at)
)

expense (
  id, org_id, vehicle_id, category, incurred_at, odometer_m,
  amount_cents, currency, vendor, notes, attachment_id,
  created_by, created_at, updated_at, deleted_at
)
```

- Se guarda el volumen canónico en mililitros y el precio total en centavos.
  La UI convierte a galones/L y calcula precio por unidad.
- La corrección de llenados parciales se calcula al leer, no se guarda.
- `is_full` indica si el tanque quedó lleno; es la base de los tramos.
- El total es obligatorio; el desglose mano de obra/repuestos solo aplica a
  mantenimiento.

### 4.5 Mantenimiento

```sql
maintenance_plan (
  id, org_id, vehicle_id, maintenance_type_id,
  interval_km, interval_months,
  last_service_m, last_service_at,
  next_due_m, next_due_at, active, notes,
  created_by, created_at, updated_at, deleted_at
)

maintenance_record (
  id, org_id, vehicle_id, plan_id NULL, maintenance_type_id,
  performed_at, odometer_m,
  labor_cents NULL, parts_cents NULL, total_cents NOT NULL,
  currency, vendor, notes, attachment_id,
  created_by, created_at, updated_at, deleted_at
  INDEX (vehicle_id, performed_at), INDEX (org_id, updated_at)
)
```

Reglas:

- La recurrencia puede ser por km, por meses o por ambos. El próximo servicio es
  el primero que se cumpla.
- `labor_cents` y `parts_cents` son opcionales; si existen, `total_cents` puede
  ser la suma o un valor manual. Si no existen, solo se guarda el total.
- Los costos de mantenimiento siguen la regla de autor o administrador.

### 4.6 Diagnóstico, anomalías y grabaciones

```sql
dtc_event (
  id, org_id, vehicle_id, read_at, source ('personal'|'shop'),
  codes_json, mil_status, freeze_frame_json, cleared,
  notes, created_by, created_at, updated_at, deleted_at
)

anomaly (
  id, org_id NULL, vehicle_id,
  detected_at, kind, severity, payload_json,
  buffer_start_at, buffer_end_at,
  status ('open'|'acknowledged'|'closed'),
  notified_at, created_at, updated_at
)

recording (
  id, org_id NULL, vehicle_id, started_at, ended_at,
  source ('personal'|'shop'), sample_rate_ms,
  retention_policy, expires_at NULL,
  chunk_count, total_samples, created_by, created_at, updated_at
)

recording_chunk (
  id, recording_id, seq, started_at, ended_at,
  sample_count, encoding ('jsonl'|'jsonl.gz'|'csv.gz'),
  data BLOB, size_bytes, sha256, created_at
  UNIQUE (recording_id, seq)
)
```

- Las grabaciones personales llevan `org_id NULL` y `expires_at`; las del
  taller llevan `org_id` y `expires_at NULL`.
- La PWA corta bloques cada **5 minutos o 2.000 muestras**, lo que ocurra
  primero, con máximo de 10 minutos. El usuario puede detener en cualquier
  momento y se hace *flush* del bloque abierto.
- El buffer de anomalía conserva **60 minutos previos** a resolución cruda y
  forma parte de una grabación marcada como buffer; no se purga antes de los
  12 meses.

### 4.7 Adjuntos (facturas/fotos)

```sql
attachment (
  id, org_id, vehicle_id, entity, entity_id, kind,
  mime, size_bytes, sha256,
  data BLOB,
  created_by, created_at, deleted_at
  INDEX (org_id, vehicle_id), INDEX (entity, entity_id)
)
```

- `data` se declara con Sequelize como `DataTypes.BLOB("long")`: en PostgreSQL
  se materializa como `BYTEA`, en MySQL como `LONGBLOB`, en SQLite como `BLOB`.
- La PWA comprime la imagen antes de subir (objetivo ≤ 1,5 MB; máximo duro
  5 MB). El servidor valida `mime`, tamaño y `sha256`.
- Límite global de subida de OpenFusionAPI: `MAX_FILE_SIZE_UPLOAD` (100 MB por
  defecto). Se bajará a 25 MB para este producto.
- Alternativa futura: S3/R2. La columna `data` se sustituiría por `storage_key`
  sin cambiar el resto del esquema.

Implementación v1 (esquema v6, `apps/shop-server`):

- `attachment.data` es un BLOB nativo de SQLite. El cuerpo HTTP es JSON, así
  que la subida viaja en base64 (también se acepta una data URL); por eso
  `MAX_BODY_BYTES` sube a 8 MB por defecto (una foto de 5 MB ocupa ~6,7 MB en
  base64). El límite propio de adjunto es 5 MB.
- MIME permitidos: JPEG, PNG, WebP, GIF, HEIC/HEIF y PDF. El servidor calcula
  `size_bytes` y `sha256`; si el cliente envía `sha256` se usa solo como
  comprobación y un desajuste devuelve 400.
- `entity` puede ser `vehicle`, `fuel_entry`, `expense`, `maintenance_plan`,
  `maintenance_record`, `dtc_event`, `anomaly` o `recording`. El servidor
  comprueba que la entidad pertenece al vehículo indicado antes de guardar.
- La PWA de taller reduce las imágenes en el navegador (máximo 1.800 px de
  lado, JPEG ≤ 1,5 MB) y ofrece un formulario opcional de factura/foto al
  registrar combustible, gastos y servicios. La galería descarga con el
  `mime` y el nombre originales; las miniaturas se piden con el token y se
  muestran con `blob:` (nunca se expone el token en una URL).
- El token de vínculo solo puede subir/descargar adjuntos de SU vehículo y
  solo con el permiso granular `attachments`; no puede borrar (la ruta de
  borrado es de organización).

### 4.8 Recordatorios y correo

```sql
reminder (
  id, org_id, vehicle_id, kind, due_at, due_m,
  channel ('in_app'|'email'), status ('pending'|'sent'|'ack'),
  sent_at, acknowledged_at, created_at, updated_at
)

notification (
  id, org_id NULL, to_email, template, payload_json,
  status ('queued'|'sending'|'sent'|'failed'),
  attempts, next_attempt_at, sent_at, error,
  created_at, updated_at
)
```

- PWA personal: recordatorios solo dentro de la app.
- PWA taller: correo automático al cliente y reporte de próximos
  mantenimientos para que recepción/técnicos contacten.
- El correo sale por una cola (`notification`) y una tarea programada cada
  pocos minutos, con reintentos y límite diario. Gmail tiene ~500 correos/día
  (2.000 en Workspace); para más volumen se cambia el SMTP.
- El reporte de próximos mantenimientos se calcula por fecha y por km, con la
  zona horaria de la ubicación.

### 4.9 Planes, uso y sincronización

```sql
plan (code PK, name, limits_json, price_cents, currency, active)

subscription (
  id, org_id, plan_code, status, provider, provider_ref,
  trial_ends_at, current_period_start, current_period_end,
  cancel_at_period_end, created_at, updated_at
)

usage_counter (
  id, org_id, period_start, period_end,
  vehicles, users, locations, storage_bytes, emails_sent,
  updated_at
  UNIQUE (org_id, period_start)
)

change_log (
  seq BIGINT AUTOINCREMENT,
  org_id, entity, entity_id, op ('upsert'|'delete'),
  rev, actor_user_id, changed_at
  INDEX (org_id, seq)
)

sync_operation (
  id, org_id, device_id, op_id, entity, entity_id,
  result ('accepted'|'conflict'|'rejected'), processed_at
  UNIQUE (org_id, op_id)
)

device (
  id, org_id NULL, user_id NULL, name, platform,
  last_seen_at, last_cursor BIGINT, created_at
)
```

`change_log` es el cursor de sincronización. `sync_operation` hace la
recepción idempotente. Los tombstones se conservan al menos **180 días**, más
que la desconexión máxima esperada de un dispositivo.

---

## 5. Unidades, moneda y presentación

Almacenamiento canónico:

- Distancia: metros.
- Volumen: mililitros.
- Dinero: centavos + código de moneda.
- Temperatura: grados Celsius.
- Presión: kPa.
- Velocidad: km/h.

Presentación configurable por organización y con override por vehículo:

| Magnitud | Opciones |
|---|---|
| Distancia | km, mi |
| Volumen | L, gal US, gal UK |
| Consumo | km/L, L/100 km, MPG US, MPG UK |
| Moneda | USD (default Ecuador), EUR, otras |
| Temperatura | °C, °F |

La conversión vive en un módulo único (`units.js`) usado por la PWA personal,
la PWA de taller y la API. Los reportes declaran la unidad usada.

---

## 6. Retención, muestreo y anomalías

### 6.1 Tabla de retención

| Dato | PWA personal | PWA taller |
|---|---|---|
| Muestras crudas (~1 s) | 15 días, +15 por confirmación (ilimitado) | Sin límite |
| Agregados de 1 minuto | 12 meses | Sin límite |
| DTC / anomalías | 12 meses | Sin límite |
| Buffer crudo de anomalía | 60 min antes + 60 min después, 12 meses | Sin límite |
| Grabaciones | 15 días (prorrogable) | Sin límite |
| Combustible, gastos, mantenimiento | Sin límite local | Sin límite |
| Auditoría | — | 24 meses |
| Tomstones de sincronización | — | 180 días |
| Log de correo | — | 12 meses |

- La prórroga es de +15 días por confirmación, sin tope, y siempre con aviso
  previo (a los 3 días y al día anterior).
- El taller no borra automáticamente; la purga es manual por rango de fechas,
  solo `admin`/`owner`, con confirmación y auditoría.
- Si un vehículo se archiva, sus datos se conservan; la purga es explícita.

### 6.2 Muestreo

- Motor encendido: muestra cruda ~1 s.
- Agregado de 1 minuto para tendencias y reportes.
- Buffer circular de 60 minutos a resolución cruda para anomalías.
- La PWA no captura en segundo plano si el sistema operativo la suspende: es
  retención de lo capturado, no captura ininterrumpida. Una app Android nativa
  queda como posibilidad futura.

### 6.3 Disparadores de anomalía (v1)

| Regla | Severidad |
|---|---|
| DTC presente | alta |
| MIL encendido | crítica |
| Temperatura de refrigerante > 105 °C durante 30 s | alta |
| Voltaje < 11,8 V con motor apagado (60 s) | media |
| Voltaje < 13,0 V con motor encendido (60 s) | alta |
| STFT/LTFT fuera de ±20 % durante 60 s | media |
| RPM por encima del corte configurado | alta |
| Pérdida de comunicación con la ECU | media |

- La detección ocurre en el cliente; el servidor puede reevaluar DTC y
  anomalías recibidas.
- Anti-duplicados: misma regla + mismo vehículo no genera otra anomalía en
  10 minutos.
- Al dispararse, se conserva el buffer previo de 60 minutos y se envía al
  taller si el vehículo está emparejado y el permiso `dtc`/`recordings` está
  activo.
- Una anomalía crítica genera notificación inmediata en la PWA del taller y
  correo si el taller lo configuró.

### 6.4 Decisión sobre la retención personal

Revisión de la fase 2: **no conviene subir los 15 días por defecto**. La PWA
personal es local-first y el límite real es la cuota de IndexedDB del navegador
(en móviles suele quedar entre unos cientos de MB y ~2 GB, compartida con el
resto del sitio). Una hora de muestras a ~1 s con todos los sensores ronda
1–3 MB; subir la ventana a 30–60 días multiplica ese consumo y aumenta el
riesgo de que el navegador desaloje datos o de que el usuario no pueda guardar
grabaciones nuevas.

Decisión:

- Mantener **15 días** de muestras y grabaciones crudas por defecto.
- Ofrecer **prórrogas de +15 días** sin tope, siempre con aviso a los 3 días y
  al día anterior; el usuario que necesita conservar más lo pide explícitamente
  y asume el espacio.
- Conservar **12 meses** los agregados de 1 minuto, DTC y anomalías; ocupan
  mucho menos y son los que aportan valor histórico y de mantenimiento.
- Guardar la foto cruda de 60 minutos solo cuando se dispara una anomalía, no
  de forma continua.
- Si en el futuro se sube el valor por defecto, hacerlo solo tras medir cuota
  real en Android/iOS y ofrecer exportación/archivo antes de ampliar.

---

## 7. Sincronización y modo offline

### 7.1 Principios

- **Local-first**: la PWA de taller escribe primero en IndexedDB y luego
  sincroniza. Si no hay red, la cola persiste.
- **IDs del cliente**: todas las entidades nuevas usan UUID v7 generado en el
  dispositivo. El servidor no reasigna IDs.
- **Idempotencia**: cada operación lleva `op_id`; el servidor la registra en
  `sync_operation` y no la aplica dos veces.
- **Cursor**: el servidor asigna `change_log.seq` por organización. El cliente
  guarda el último `seq` aplicado.
- **Tombstones**: los borrados viajan como `op: delete` y se conservan 180 días.
- **Autoridad de tiempo**: `captured_at` lo pone el cliente; `updated_at` y
  `rev` los pone el servidor.

### 7.2 Push

```http
POST /api/obd2-garage/sync/push/prd
Authorization: Bearer <jwt>
Content-Type: application/json

{
  "device_id": "uuid",
  "cursor": 12345,
  "changes": [
    {
      "op_id": "uuid",
      "entity": "fuel_entry",
      "op": "upsert",
      "id": "uuid",
      "base_rev": 3,
      "data": { "...": "..." },
      "captured_at": "2026-12-03T14:00:00Z"
    }
  ]
}
```

Respuesta:

```json
{
  "accepted": 9,
  "conflicts": [
    {
      "op_id": "uuid",
      "entity": "vehicle",
      "id": "uuid",
      "server_rev": 4,
      "server_data": { "...": "..." }
    }
  ],
  "rejected": [],
  "cursor": 12360
}
```

Límites: 500 operaciones o 5 MB por lote. El cliente parte la cola.

### 7.3 Pull y caché de lectura

```http
GET /api/obd2-garage/sync/pull?since=12345&limit=500
```

Devuelve cambios en orden de `seq`, incluyendo borrados, y el nuevo cursor. El
cliente aplica cada página EN ORDEN a su caché de lectura (IndexedDB) con
`onApply` secuencial: el cursor local significa «última `seq` aplicada a las
stores locales». Como el cambio lleva el payload completo de la fila, aplicar
en orden reconstruye el estado actual (upsert sobrescribe, delete elimina).

Reglas del cliente (implementadas en `createReadCache` + PWA de taller):

- Caché **por organización**: base `shop.cache.v1.<orgId>` con un almacén por
  entidad, uno para respuestas calculadas (catálogos, métricas guardadas) y
  uno de metadatos (cursor, hora de la última sincronización).
- El cursor del **push response no se adopta**: es informativo; adoptarlo
  saltaría cambios de otros dispositivos aún no aplicados localmente.
- Si el cursor del motor difiere del de la caché (una store se limpió, o se
  vació localStorage), se retrocede al menor: reaplicar es idempotente y
  reconstruye lo que falte.
- Tras cada mutación exitosa, al recuperar red y al volver a primer plano se
  hace pull página a página hasta alcanzar al servidor.
- Lecturas sin conexión: las vistas de vehículos, ficha (línea de tiempo,
  métricas recalculadas en el cliente) y catálogos se sirven de la caché; la
  ficha y los formularios muestran los datos de la última sincronización.
  Ajustes (miembros, ubicaciones) todavía requieren red.
- Las respuestas calculadas del servidor (métricas) se guardan como reserva;
  el recálculo desde las stores es siempre más fresco y tiene preferencia.
- Archivar un vehículo es op='delete' en `change_log`: la caché local lo
  elimina de las listas (en línea sigue visible con filtro de estado).
- `/sync/snapshot` sigue pendiente como optimización: la repetición del pull
  desde 0 reconstruye el estado incluso después de la purga, porque esta es
  **compactación replay-segura** (conserva la última fila de cada entidad
  viva; los grupos cuyo último cambio es un tombstone vencido desaparecen
  completos, sin resurrecciones).

### 7.4 Resolución de conflictos

| Entidad | Política |
|---|---|
| `fuel_entry`, `expense`, `maintenance_record`, `dtc_event`, `anomaly`, `recording_chunk` | Append-only: si el `id` es distinto se conservan ambos; si el mismo `id` difiere, gana el servidor y se avisa. |
| `vehicle`, `customer`, `maintenance_plan`, `reminder`, catálogos | `base_rev` obligatorio; si no coincide, el servidor devuelve conflicto y la UI decide. |
| Configuración de organización/ubicación | Solo servidor; la PWA no la sobrescribe offline. |

### 7.5 Outbox local

- Motor puro en `@obd2/shop-core` (`createSyncEngine`): la cola vive en un
  adaptador de almacenamiento inyectable. La PWA de taller usa localStorage
  (clave `shop.sync.<org>`); IndexedDB queda para el pull y la caché de
  lectura. La PWA personal ya tenía su cola (`packages/ui/src/outbox.js`).
- Cada op lleva `op_id` (UUID v7), entidad, `op` (upsert/delete), `id` del
  cliente, `data` y `base_rev` cuando la entidad la exige.
- Reintento exponencial (2 s, 10 s, 1 min, 5 min, 15 min) con jitter ≤ 20 %;
  un fallo de red no intenta el resto de lotes (el orden importa).
- Al recuperar red o volver a primer plano, se vacía la cola.
- La UI muestra «Sin conexión», «N pendientes» y avisos de conflicto;
  los conflictos se resuelven recargando del servidor (gana el servidor).

### 7.6 Emparejamiento

1. El taller crea el vehículo y genera un código de 8 caracteres (TTL 10 min,
   un solo uso) y un QR con la URL de la PWA personal.
2. El cliente escanea o escribe el código y confirma los permisos.
3. El servidor crea `vehicle_link` en estado `active`.
4. La PWA personal sube lo autorizado; si está offline, encola.
5. El cliente puede revocar el vínculo; el servidor marca `revoked` y deja de
   aceptar escrituras. La copia local permanece.

El código se guarda como hash; nunca en claro.

Implementación (fase 3.6):

- Código de 8 caracteres sin ambigüedads (sin `0/O`, `1/I/L`, alfabeto de 31),
  generado en el servidor con `crypto` y guardado como **HMAC-SHA256** con
  `JWT_KEY` de pepper. Tabla `vehicle_link` (esquema v4) con `expires_at` y
  contador `attempts` (máximo 5 por código) y límite por IP de 30/min.
- Genera el código quien puede editar el vehículo (`vehicle.update`, técnico+);
  un código nuevo por vehículo revoca el pendiente anterior.
- **Aceptación sin cuenta**: `POST /vehicle-links/accept` es público (limitado)
  y devuelve un **JWT de vínculo** (`typ: 'link'`, sub = id del vínculo,
  TTL 365 días) que solo abre `GET /link/me`, `PATCH /vehicle-links/:id`
  (propios permisos) y `DELETE /vehicle-links/:id` (revocarse). NO abre rutas
  de organización ni sync. Desde el taller, PATCH/DELETE exigen
  `vehicle.archive` (owner/admin); un member `customer` solo lista vínculos
  de sus vehículos.
- Contenido del QR: `<URL PWA personal>?vinculo=CÓDIGO&servidor=<origen
  taller>`. La PWA personal (tarjeta «Taller» en el panel de conexión) abre
  el diálogo precargado; el taller debe permitir ese origen en `CORS_ORIGINS`.
- El panel de conexión muestra siempre la **versión de la app**
  (`<meta name="app-version">` inyectada por el build; la PWA de taller la
  toma de `/health`). También se muestra en la tarjeta de vinculación.
- La subida real de DTC/anomalías/grabaciones llega con las tablas de
  diagnóstico (fase 4): el token de vínculo y `permissions_json` ya son el
  control de acceso de esas rutas.

---

## 8. Catálogo de endpoints

Base: `https://<host>/api/obd2-garage/<recurso>/<acción>/<entorno>`.
Entornos: `dev`, `qa`, `prd`. Acceso por defecto: **Bearer (2)**. Todas las
respuestas son JSON; los errores usan `{ error, code, trace_id }`.

Implementación actual (`apps/shop-server`, primer corte de Fase 3):

- Las tablas se exponen en estilo REST (`GET/POST /vehicles`,
  `PATCH/DELETE /vehicles/:id`, …); las listas aceptan `limit`, `offset`,
  `q` y `count=1`. El sufijo de entorno es **opcional** en todas las rutas
  (`/vehicles/prd` ≡ `/vehicles`) para desplegar detrás de OpenFusionAPI sin
  tocar los clientes.
- `DELETE /vehicles/:id` y `DELETE /locations/:id` son **archivado**: dejan
  `status='archived'` (vehículos) o `deleted_at` (ubicaciones) sin tocar el
  historial; el borrado físico es la purga de Fase 5.
- `DELETE /members/:id` revoca el acceso eliminando la membresía (hard delete)
  y lo deja auditado; evita chocar con el índice único `(org_id, user_id)`
  cuando se vuelve a invitar. Los tombstones de sincronización se registran a
  nivel de `change_log` en la siguiente entrega.
- El único `/health` público devuelve versión de esquema y hora; todo lo demás
  exige token.

### 8.1 Autenticación y sesión

| Método | Ruta | Acceso | Propósito |
|---|---|---|---|
| POST | `/auth/login` | 0/1 | Login Basic → JWT (delega en system). |
| GET | `/auth/me` | 2 | Usuario, organizaciones y rol activo. |
| POST | `/auth/refresh` | 2 | Renovar token (requiere mejora en libOpenFusionAPI). |
| POST | `/auth/logout` | 2 | Invalidar dispositivo. |

### 8.2 Organización, ubicaciones y miembros

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| GET | `/orgs` | cualquiera | Organizaciones del usuario. |
| POST | `/orgs` | autenticado | Crear taller/cadena (onboarding). |
| GET | `/orgs/current` | miembro | Datos y ajustes. |
| PATCH | `/orgs/current` | admin | Nombre, zona horaria, moneda, unidades. |
| GET | `/locations` | miembro | Ubicaciones de la organización. |
| POST | `/locations` | admin | Crear ubicación. |
| PATCH | `/locations/:id` | admin | Editar ubicación. |
| DELETE | `/locations/:id` | owner | Archivar ubicación. |
| GET | `/members` | admin | Miembros y roles. |
| POST | `/members` | admin | Invitar/crear miembro. |
| PATCH | `/members/:id` | admin | Cambiar rol o estado. |
| DELETE | `/members/:id` | admin | Revocar acceso. |

### 8.3 Vehículos, clientes y vínculos

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| GET | `/vehicles` | miembro | Lista filtrable por ubicación/estado. |
| POST | `/vehicles` | técnico/recepción | Alta con UUID del cliente. |
| GET | `/vehicles/:id` | miembro | Ficha e historial resumido. |
| PATCH | `/vehicles/:id` | técnico | Editar ficha. |
| DELETE | `/vehicles/:id` | admin | Archivar (no borra historial). |
| GET | `/customers` | miembro | Buscar propietarios. |
| POST | `/customers` | recepción | Alta de propietario. |
| PATCH | `/customers/:id` | recepción | Editar contacto. |
| POST | `/vehicles/:id/pairing-code` | técnico | Generar código/QR. |
| GET | `/vehicle-links` | miembro | Vínculos activos. |
| POST | `/vehicle-links/accept` | customer | Aceptar código y permisos. |
| PATCH | `/vehicle-links/:id` | customer/admin | Cambiar permisos. |
| DELETE | `/vehicle-links/:id` | customer/admin | Revocar vínculo. |

### 8.4 Catálogos y ajustes

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| GET | `/catalogs/fuel-types` | miembro | Globales + overrides. |
| POST | `/catalogs/fuel-types` | admin | Crear/override. |
| PATCH | `/catalogs/fuel-types/:id` | admin | Renombrar/desactivar. |
| GET | `/catalogs/maintenance-types` | miembro | Tipos y categorías. |
| POST | `/catalogs/maintenance-types` | admin | Crear/override. |
| PATCH | `/catalogs/maintenance-types/:id` | admin | Editar. |
| GET | `/settings/units` | miembro | Unidades efectivas. |
| PATCH | `/settings/units` | admin | Cambiar unidades. |

### 8.5 Combustible, gastos y mantenimiento

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| GET | `/fuel-entries` | miembro | Historial y métricas. |
| POST | `/fuel-entries` | técnico | Registrar tanqueo. |
| PATCH | `/fuel-entries/:id` | autor/admin | Editar (auditado). |
| DELETE | `/fuel-entries/:id` | autor/admin | Borrar (auditado). |
| GET | `/expenses` | miembro | Gastos por vehículo/rango. |
| POST | `/expenses` | técnico | Registrar gasto. |
| PATCH | `/expenses/:id` | autor/admin | Editar (auditado). |
| DELETE | `/expenses/:id` | autor/admin | Borrar (auditado). |
| GET | `/maintenance-plans` | miembro | Planes por km/meses. |
| POST | `/maintenance-plans` | técnico | Crear plan. |
| PATCH | `/maintenance-plans/:id` | técnico | Editar plan. |
| DELETE | `/maintenance-plans/:id` | admin | Desactivar. |
| GET | `/maintenance-records` | miembro | Historial de servicios. |
| POST | `/maintenance-records` | técnico | Registrar servicio y costos. |
| PATCH | `/maintenance-records/:id` | autor/admin | Editar (auditado). |
| DELETE | `/maintenance-records/:id` | autor/admin | Borrar (auditado). |
| GET | `/vehicles/:id/timeline` | miembro | Línea de tiempo unificada. |
| GET | `/vehicles/:id/metrics` | miembro | Consumo, costos, próximos servicios. |

### 8.6 Diagnóstico, anomalías y grabaciones

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| GET | `/dtc-events` | miembro | Historial de códigos. |
| POST | `/dtc-events` | técnico | Registrar lectura/borrado. |
| GET | `/anomalies` | miembro | Anomalías abiertas/históricas. |
| POST | `/anomalies` | técnico/customer | Registrar anomalía detectada. |
| PATCH | `/anomalies/:id` | técnico | Reconocer/cerrar. |
| GET | `/recordings` | miembro | Lista y estado. |
| POST | `/recordings` | técnico/customer | Abrir grabación. |
| POST | `/recordings/:id/chunks` | técnico/customer | Subir bloque (idempotente por `seq`). |
| GET | `/recordings/:id/chunks/:seq` | miembro | Descargar bloque. |
| DELETE | `/recordings/:id` | admin | Purga explícita. |

Implementación (fase 4.1, esquema v5):

- Tablas `dtc_event`, `anomaly`, `recording` y `recording_chunk` (docs §4.6).
  Los bloques se guardan como texto JSONL con `size_bytes` y `sha256`
  **calculados en el servidor**; `UNIQUE (recording_id, seq)` hace la subida
  idempotente (reenviar un `seq` devuelve el bloque existente, no lo reescribe).
- Las rutas son `scope: any`: aceptan personal del taller (matriz de roles) o
  el **JWT de vínculo** de la PWA personal. El vínculo solo ve y escribe SU
  vehículo, y solo si `permissions_json` autoriza `dtc` (lecturas y anomalías)
  o `recordings` (grabaciones y bloques). Intentar otro `vehicleId` da 404.
- `source` lo decide el servidor: `personal` para vínculos, `shop` para el
  personal. Las grabaciones personales reciben `expires_at` a 15 días
  (prorrogable, docs §6.1); las del taller, sin caducidad.
- `POST /recordings` acepta un `id` UUID del cliente para reintentos
  idempotentes. Una grabación cerrada no acepta más bloques del taller (409);
  el vínculo puede enviar el bloque final.
- Un member `customer` solo lista lecturas/anomalías/grabaciones de sus
  vehículos. `PATCH /anomalies/:id` reconoce/cierra; `DELETE /recordings/:id`
  exige `purge` (owner/admin). Todo queda en auditoría.

Implementación de la PWA personal (fase 4.2):

- `packages/ui/src/shop-sync.js` mantiene una cola local (`Outbox`,
  `obd.shopoutbox.v1`) de lecturas de DTC, anomalías y grabaciones terminadas.
  Cada operación lleva el vehículo local y un `opId` idempotente; solo se
  envían las del vehículo emparejado y con el permiso correspondiente
  (`dtc` para códigos; `dtc` o `recordings` para anomalías; `recordings` para
  grabaciones). Si no hay permiso, el dato se conserva y aparece como «espera
  permiso»; si falla la red, se reintenta al volver la conexión.
- Las grabaciones se leen de IndexedDB y se envían por bloques de hasta
  700 KB / 2000 registros JSONL, con un mapa local
  (`obd.shoprec.v1`: cabecera y siguiente bloque) para que un reintento no
  duplique ni la cabecera ni los bloques (además de `UNIQUE(recording_id,seq)`
  en el servidor).
- El historial local de DTC ya existía (`FuelStore.saveDtc`); ahora la
  pestaña Códigos lo muestra (últimas 20 lecturas, con fecha, origen, MIL y
  borrados) y cada lectura/borrado se encola. Se conserva 12 meses por la
  poda local existente.
- Pruebas: 7 nuevas en `packages/ui/test/shop-sync.test.js` y E2E con la PWA
  servida: historial visible y DTC/anomalía/grabación llegando al taller.

### 8.7 Adjuntos

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| POST | `/attachments` | técnico | Subir foto o PDF (base64 o data URL). |
| GET | `/attachments/:id` | miembro | Descargar con `mime` correcto. |
| DELETE | `/attachments/:id` | autor/admin | Borrar (auditado). |

Implementación (fase 4.3):

- `GET /attachments` lista metadatos (nunca el BLOB) filtrado por organización,
  vehículo, entidad, `entityId` y `kind`; el vínculo se limita a su vehículo y
  `customer` a los vehículos de su ficha.
- `GET /attachments/:id` devuelve binario con `Content-Type` y
  `Content-Disposition: inline; filename="…"`. `app.js` detecta la respuesta
  `{ binary: { mime, body, filename } }` y escribe el Buffer sin pasar por
  JSON; CORS expone `Content-Type`, `Content-Length` y `Content-Disposition`.
- `POST /attachments` acepta base64 o data URL, valida MIME, tamaño (≤ 5 MB) y
  pertenencia de la entidad al vehículo, y calcula `sha256` en el servidor.
  Con token de vínculo exige el permiso `attachments` y fuerza el vehículo del
  token. `DELETE` es solo para autor/owner/admin y queda auditado; el vínculo
  no puede borrar.
- Pruebas: 4 nuevas en `apps/shop-server/test/attachments.test.js` (subida y
  descarga binaria, permiso del vínculo, aislamiento entre talleres y
  validación de MIME/base64/sha/entidad/tamaño).

### 8.8 Sincronización

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| POST | `/sync/push` | miembro | Lote idempotente de cambios. |
| GET | `/sync/pull` | miembro | Cambios desde cursor. |
| GET | `/sync/snapshot` | miembro | Respaldo paginado completo. |
| GET | `/sync/status` | miembro | Cursor, pendientes, versión de esquema. |

### 8.9 Reportes, recordatorios y correo

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| GET | `/reports/upcoming-maintenance` | miembro | Próximos servicios por fecha/km. |
| GET | `/reports/costs` | miembro | Costos por vehículo/periodo. |
| GET | `/reminders` | miembro | Recordatorios pendientes. |
| POST | `/reminders/:id/ack` | miembro | Marcar como atendido. |
| POST | `/notifications/test` | admin | Probar SMTP. |

### 8.10 Administración y facturación

| Método | Ruta | Rol | Propósito |
|---|---|---|---|
| POST | `/admin/schema/apply` | API key/admin | Aplicar migraciones idempotentes. |
| POST | `/admin/retention/purge` | owner/admin | Purga por fechas (auditada). |
| GET | `/admin/audit` | admin | Consultar auditoría. |
| GET | `/admin/usage` | admin | Uso vs. límites del plan. |
| GET | `/admin/health` | admin | Estado de DB, cola y tareas. |
| GET | `/billing/plans` | público | Planes disponibles. |
| GET | `/billing/subscription` | admin | Suscripción actual. |
| POST | `/billing/checkout` | owner | Iniciar pago. |
| POST | `/billing/webhook` | 0 + firma | Webhook del proveedor. |
| GET | `/billing/invoices` | owner | Facturas. |

---

## 9. OpenFusionAPI: mapeo y brechas

### 9.1 Lo que ya resuelve

| Necesidad | Pieza |
|---|---|
| Autenticación | Login Basic → JWT Bearer; bloqueo por intentos; roles de plataforma. |
| Contexto de usuario | `request.openfusionapi.user = { admin: { iduser, username, email, ctrl } }`. |
| Base de datos | Handlers JS con `sequelize` inyectado (transacciones, multi-paso) y handler SQL simple. |
| Correo | `nodemailer` inyectado + AppVars SMTP. |
| Tareas programadas | `IntervalTask` con cron, zona horaria y límites de ejecución. |
| Auditoría de plataforma | `ofapi_audit_log` (acciones administrativas). |
| CORS | Configurable por endpoint. |
| Despliegue | Docker, Procfile, backups y migración de endpoints. |
| Administración | GUI Svelte o MCP. |

### 9.2 Brechas y trabajo de plataforma

1. **Pool compartido de Sequelize.** Cada handler que crea su propia instancia
   abre un pool nuevo. Para SaaS hay que exponer `ofapi.db` (una instancia por
   app/dialecto) o usar el handler SQL en lecturas calientes. Es un cambio
   pequeño en libOpenFusionAPI.
2. **Contexto de usuario documentado.** `request.openfusionapi.user` funciona
   pero es interno. Formalizarlo como API pública y añadir un alias
   `request.user` para no depender de detalles.
3. **Refresh token.** El login emite `refresh_token` pero no hay endpoint para
   canjearlo. Opciones: añadir `/auth/refresh` o usar `exp_time` largo
   (30–90 días) para técnicos. Se prefiere añadir refresh.
4. **Migraciones de negocio.** `alter: true` solo cubre tablas de plataforma.
   Se añade `schema_migration` + endpoint `/admin/schema/apply` idempotente y
   protegido, con el SQL versionado en el repositorio.
5. **Sin RLS.** El aislamiento es responsabilidad del código. Un módulo único
   de datos resuelve `org_id` desde el JWT y los tests prueban fugas entre
   organizaciones.
6. **Sin `fs` en el sandbox.** Las fotos van a la base de datos (BLOB) o a
   almacenamiento externo por `fetch`. v1: base de datos.
7. **Límite de cuerpo.** `MAX_FILE_SIZE_UPLOAD=100` MB por defecto; se baja a
   25 MB. El límite real de fotos es 5 MB. En `apps/shop-server`,
   `MAX_BODY_BYTES` es 8 MB por defecto para que quepa una foto de 5 MB en
   base64; las grabaciones cortan bloques de 4 MB.
8. **Timeout de VM.** 60 s por endpoint. La subida de bloques debe ser pequeña
   (≤ 5 MB) y las tareas de purga, por lotes.
9. **SQLite en Heroku.** El sistema de archivos es efímero; el SaaS usa
   PostgreSQL. SQLite se queda para desarrollo y autoalojamiento.
10. **Auditoría de negocio.** `ofapi_audit_log` no cubre cambios de costos; se
    implementa `audit_event` en el módulo de datos.

### 9.3 Variables de aplicación

| Variable | Uso |
|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | Servidor de correo. |
| `SMTP_USER`, `SMTP_PASS` | Credenciales (Gmail: contraseña de aplicación). |
| `MAIL_FROM` | Remitente visible. |
| `APP_BASE_URL` | Enlaces en correos y QR. |
| `BILLING_PROVIDER` | `stripe`, `payphone`, `kushki`, `none`. |
| `STRIPE_SECRET`, `STRIPE_WEBHOOK_SECRET` | Pago. |
| `RETENTION_DEFAULTS_JSON` | Días de retención por tipo. |
| `PURGE_BATCH_SIZE` | Filas por lote en la purga. |
| `SCHEMA_VERSION` | Versión esperada por la API. |

### 9.4 Tareas programadas

| Tarea | Frecuencia | Acción |
|---|---|---|
| `retention-sweep` | diaria 03:00 UTC | Purga datos personales vencidos y avisa antes. |
| `maintenance-reminders` | diaria por zona | Genera recordatorios y correos. |
| `notification-dispatch` | cada 5 min | Envía cola de correo con reintentos. |
| `usage-rollup` | diaria | Recalcula vehículos, usuarios y almacenamiento. |
| `anomaly-followup` | cada 15 min | Cierra anomalías sin actividad y notifica críticas. |
| `backup-check` | diaria | Verifica respaldo y espacio. |

---

## 10. Seguridad

- JWT Bearer en todas las rutas de negocio. CORS restringido a
  `https://rdsslab.github.io` y al dominio propio.
- La organización se resuelve del token + membresía; se ignora cualquier
  `org_id` del cuerpo.
- Validación de entrada y límites de tamaño en cada endpoint.
- Fotos: validar `mime`, tamaño y `sha256`; nunca confiar en la extensión.
- Códigos de emparejamiento: hash, TTL, un solo uso, límite de intentos.
- Costos: regla autor/admin aplicada en el servidor, no solo en la UI.
- Purga: doble confirmación y auditoría con rango y conteos.
- Secretos en variables de entorno; nunca en el repositorio.
- Backups cifrados y restauración probada.
- Tests de aislamiento entre organizaciones en cada release.

---

## 11. Despliegue

### 11.1 Heroku + PostgreSQL

```text
web: node index.js
```

Variables mínimas:

```text
DATABASE_URL=postgres://...
USE_HEROKU_POSTGRESQL=true
JWT_KEY=<secreto aleatorio largo>
NODE_ENV=production
TZ=UTC
MAX_FILE_SIZE_UPLOAD=25
APP_BASE_URL=https://app.obd2garage.com
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<cuenta>
SMTP_PASS=<contraseña de aplicación>
MAIL_FROM=OBD2 Garage <no-reply@obd2garage.com>
```

- Add-on de PostgreSQL con backups diarios.
- `DATABASE_URL` con SSL (`USE_HEROKU_POSTGRESQL`).
- Un dyno web y uno worker si las tareas programadas lo requieren; mientras
  tanto, `IntervalTask` dentro del proceso web.
- Migraciones al arrancar o por `/admin/schema/apply` con API key.
- Health check en `/api/obd2-garage/admin/health/prd`.

### 11.2 Alternativas

- VPS con Docker Compose (OpenFusionAPI + PostgreSQL) para autoalojamiento.
- Neon/Supabase/RDS como PostgreSQL gestionado.
- SQLite solo para desarrollo local y demo.

### 11.3 Correo

- Gmail: `smtp.gmail.com:587`, STARTTLS, contraseña de aplicación.
- Límite ~500/día (2.000 Workspace). La cola controla el ritmo.
- Para crecer: Resend, Postmark, SES o Mailgun; solo cambian las variables.
- SPF/DKIM del dominio para evitar spam.

### 11.4 Front-end

- PWA personal: `https://rdsslab.github.io/obd2-garage/`.
- PWA taller: **servida por el propio servidor del taller** (`apps/shop-server`
  entrega el shell estático en su dominio) o instalación propia. Decisión:
  **no se publica en GitHub Pages** — es una app de negocio con configuración
  del servidor; nada de talleres vive en el dominio público de la PWA personal.
- Builds separadas (`main-direct` y `main-shop`) desde el mismo código.
- El servidor se configura en la PWA de taller (URL base + entorno).
- Service Worker cachea el shell; los datos viven en IndexedDB.

---

## 12. Capacidad y rendimiento

Supuestos: 24 talleres, 3 técnicos por taller (72 usuarios), 5 vehículos
nuevos por taller al mes (120/mes, 1.440 el primer año).

- **DB**: PostgreSQL con pool de 10–20 conexiones por dyno. Índices por
  `org_id`, `vehicle_id` y fechas.
- **Grabaciones**: ~1 Hz, JSONL comprimido ~100 KB por hora. 120 vehículos ×
  4 grabaciones/mes × 0,5 h ≈ 240 h/mes ≈ 24 MB/mes. Crece linealmente con el
  uso, no es el cuello de botella.
- **Fotos**: el mayor consumo. 5 facturas/vehículo/mes × 1 MB × 120 ≈ 600 MB/
  mes en el peor caso. Los planes limitan almacenamiento y la PWA comprime.
- **Correo**: 120 vehículos × 2 recordatorios/mes ≈ 240 correos/mes; cabe en
  Gmail, pero la cola y el proveedor configurable evitan el límite.
- **Sincronización**: lotes de 500 ops / 5 MB; la mayoría de cambios son
  pequeños. Un vehículo con 10 años de historial se pagina.
- **Backups**: diarios, retención 30 días, restauración trimestral probada.

---

## 13. Fases de implementación

### Fase 0 — Renombre y diseño (completada)

- [x] Renombrar el repositorio a `obd2-garage`.
- [x] Actualizar URLs en README y documentación.
- [x] Escribir este documento.
- [ ] Validar planes/precios y proveedor de pago (no bloquea el esquema).

### Fase 1 — PWA personal: catálogos y libro de gastos (completada)

- [x] Catálogos editables de combustible y mantenimiento.
- [x] Unidades universales y moneda.
- [x] Libro de combustible/gastos con desglose mano de obra/repuestos.
- [x] Planes de mantenimiento por km y meses, con recordatorios in-app.
- [x] Migración de datos actuales con respaldo previo.
- [x] Exportación JSON y reporte HTML.
- [x] Importación JSON (vehículo y respaldo completo, idempotente).
- [x] Respaldo completo del dispositivo en un solo JSON.

### Fase 2 — Retención y diagnóstico personal (completada)

- [x] Muestreo 1 s + agregados de 1 min.
- [x] Grabaciones por bloques de 5–10 min / 2.000 muestras, con continuación automática.
- [x] Buffer de anomalía de 60 min y disparadores v1.
- [x] Retención 15 días + prórrogas de 15 días con aviso a 3 días y al día anterior.
- [x] DTC/anomalías y agregados 12 meses.
- [x] Cola local (`outbox`) y preparación para emparejamiento.

### Fase 3 — Servidor y PWA de taller

- [x] Primer corte del servidor: `apps/shop-server` con esquema v1
  (organización, ubicaciones, membresías, clientes, vehículos, auditoría),
  migraciones versionadas y SQLite vía `node:sqlite` (sin dependencias npm).
- [x] Auth: scrypt + JWT HS256, login con límite de intentos, registro de
  talleres (desactivable) y organización activa por `X-Org-Id` validada.
- [x] Roles y aislamiento: matriz de capacidades en `@obd2/shop-core`, filtro
  `org_id` en un único módulo de datos y pruebas de fuga cruzada.
- [x] Vehículos, clientes, ubicaciones y miembros con auditoría
  `before`/`after` en cada mutación (mismo actor, misma transacción).
- [x] Esquema v2: catálogos (globales precargados + override por taller),
  combustible, gastos, planes y registros de mantenimiento, con regla de
  costos aplicada en el servidor (`canMutateCost`: autor o admin/owner),
  recálculo de planes al registrar servicios, línea de tiempo y métricas.
- [ ] Portar el módulo de datos a la app `obd2-garage` de OpenFusionAPI.
- [x] Sincronización (esquema v3): `change_log` con `seq` por organización y
  `sync_operation` para idempotencia. `POST /sync/push` (lotes ≤ 500 ops),
  `GET /sync/pull` (orden por seq, tombstones incluidos) y `GET /sync/status`.
  Conflictos: `rev` exigido en vehicle/customer/plan; costos append-only
  (si el mismo id difiere, gana el servidor y se informa). Las mutaciones
  REST también alimentan `change_log`, así que REST y sync comparten el
  historial de replicación. `/sync/snapshot` queda pendiente.
- [x] Shell de la PWA de taller **servido por el propio `apps/shop-server`**
  (decisión: nunca en GitHub Pages): login, selector de organización,
  vehículos, ficha con línea de tiempo/métricas/combustible/gastos/
  mantenimiento, ajustes con ubicaciones y miembros. Instalable (manifest +
  service worker que cachea solo el shell).
- [x] Motor local-first en `@obd2/shop-core` (`createSyncEngine`): cola con
  `op_id` idempotente, lotes por tamaño (5 MB) y contador, reintentos con
  retroceso 2 s…15 min + jitter y cursor persistente.
- [x] PWA de taller offline (primer corte): altas y borrados de vehículos,
  costos y planes se encolan sin red con indicador «Sin conexión / N
  pendientes / Sincronizado» y se envían solos al volver la conexión
  (probado en Chromium real). Las lecturas todavía requieren red.
- [x] Caché de lectura en IndexedDB (`createReadCache` en shop-core +
  `idbCacheAdapter`): el pull se aplica en orden a stores por entidad y la
  consulta sin red funciona — arranque offline con sesión guardada, lista de
  vehículos con búsqueda, ficha con línea de tiempo y métricas recalculadas
  en el cliente, catálogos. Probado en Chromium real (recarga con red emulada
  caída a nivel de navegador). `/sync/snapshot` sigue pendiente como
  optimización (la repetición del pull lo sustituye).
- [x] Emparejamiento por código/QR (esquema v4, `vehicle_link`): código de 8
  caracteres sin ambigüedades, HMAC con pepper, TTL 10 min, un solo uso,
  límites de intentos (por código y por IP). QR generado en el navegador con
  `qrMatrix`/`qrSvg` en shop-core (sin dependencias, byte mode, EC L, v1–5).
  Aceptación SIN cuenta con JWT de vínculo (`typ: 'link'`) acotado a un
  vehículo; consentimiento granular (`permissions_json`), cambio de permisos
  y revocación (por el propio cliente o admin/owner). Tarjeta «Taller» en la
  PWA personal con arranque desde el QR (`?vinculo=…&servidor=…`). La subida
  real de datos llega con las tablas de diagnóstico (fase 4).
- [x] Versión de app en el panel de conexión: la PWA personal la inyecta el
  build (`<meta name="app-version">`, paquete) y la PWA de taller la toma de
  `/health` (versión del paquete del servidor); se muestra en el panel de
  conexión («Sesión» y tarjeta «Taller») y en la tarjeta de vinculación.
- [x] Purga de retención (docs §6.1 y §8.5): `POST /admin/retention/purge`
  (`purge`, owner/admin), manual por fechas (`days ≥ 180` o `before` ISO),
  confirmación con `dryRun: true`, por lotes (`PURGE_BATCH_SIZE`, 1000) y
  auditada (`admin.purge`). Compactación replay-segura de `change_log`
  (conserva la última fila de cada entidad viva; los grupos terminados en
  tombstone vencido se purgan completos), `sync_operation` vencidas y
  `audit_event` con suelo de 24 meses. Los datos de negocio NUNCA se purgan
  aquí: el borrado físico del historial es la purga de Fase 5.

### Fase 4 — Taller completo

- [x] 4.1 Diagnóstico en el servidor (esquema v5): `dtc_event`, `anomaly`,
  `recording` y `recording_chunk`; endpoints §8.6 con historial completo de
  códigos, anomalías con reconocer/cerrar, grabaciones con bloques
  idempotentes (hash del servidor) y permiso granular del vínculo
  (`dtc`/`recordings`). La ficha del vehículo en la PWA de taller muestra el
  historial, las anomalías y las grabaciones.
- [x] 4.2 Subida desde la PWA personal: cada lectura de DTC y cada anomalía
  se guarda localmente (12 meses, docs §6.1) y se encola si hay vínculo y
  permiso. Las grabaciones de viaje se suben por bloques idempotentes leyendo
  IndexedDB. Cola `Outbox` en localStorage (`obd.shopoutbox.v1`) con reintento
  al recuperar red; estado y botón «Sincronizar ahora» en la tarjeta «Taller».
  La pestaña Códigos muestra el historial local de lecturas (fecha, códigos,
  MIL, borrados), no solo la última.
- [x] 4.3 Fotos y facturas en la base (esquema v6): tabla `attachment` con
  BLOB, endpoints §8.7 (subida base64, lista de metadatos, descarga binaria y
  borrado auditado), permiso granular `attachments` para el vínculo y galería
  en la ficha del vehículo. La PWA de taller reduce las imágenes antes de
  subirlas y permite adjuntar factura/foto al registrar combustible, gastos y
  servicios. `MAX_BODY_BYTES` sube a 8 MB para que quepa una foto de 5 MB en
  base64.
- Reportes de próximos mantenimientos y costos.
- Correo automático y cola de notificaciones.
- Purga por fechas de datos de negocio (la de metadatos de sincronización y
  auditoría ya está en Fase 3).
- Multiubicación para cadenas.

### Fase 5 — SaaS y operación

- Planes, límites y uso.
- Facturación (Stripe/local) y webhooks.
- Despliegue Heroku/PostgreSQL, backups y monitoreo.
- Pruebas de carga y de aislamiento.
- Documentación de operación.

### Fase 6 — Opcional

- App Android (Capacitor) para captura en segundo plano.
- ESP32 experimental.
- Integraciones (WhatsApp, exportaciones contables).

### Ajustes de UI anotados (PWA personal)

Pendientes levantados al cerrar la Fase 3; se resolverán en la pasada de UX
final de la Fase 4. El punto 4 ya quedó resuelto en la fase 4.2 (historial
local en la pestaña Códigos; queda pendiente solo la revisión visual).

1. **Catálogos dentro de «Perfil»**: el selector/editor de vehículos y
   catálogos vive en la pestaña Perfil. Debe moverse a **Ajustes**, salvo que
   haya una razón de producto para dejarlo junto a los datos del vehículo
   activo (p. ej. cambiar de vehículo es una acción frecuente desde el perfil).
   Decisión propuesta: mover a Ajustes y dejar en Perfil solo un atajo «Cambiar
   vehículo».
2. **Número de parte en mantenimiento**: añadir un campo opcional
   `part_number` (número de parte del repuesto) al registro de mantenimiento,
   tanto en la PWA personal como en la de taller, con su columna en la tabla
   y su exportación CSV. Requiere migración del modelo y de la exportación
   JSON (retrocompatible: campo opcional).
3. **Botón «Editar vehículo» en el panel Combustible**: sobra; la edición del
   vehículo debe estar solo en Perfil/Ajustes. Eliminar el botón de ese panel.
4. **Historial de códigos en la pestaña Códigos** *(resuelto en 4.2)*: la
   pestaña muestra las últimas lecturas guardadas localmente (fecha, códigos,
   MIL, borrados) además de la lectura actual; se conservan 12 meses (docs
   §6.1) y, si hay vínculo, se suben al taller con permiso `dtc`. Queda
   pendiente una revisión visual del bloque de historial.
5. **Dos botones «Grabar»**: aclaración funcional. El botón «Grabar» de
   **Tiempo real** (`#liveRec`) y el botón «Iniciar grabación» de la pestaña
   **Grabar** (`#tripToggle`) ejecutan la MISMA acción (`toggle` de
   `trip-ui.js`): abren o cierran la misma grabación de viaje. La pestaña
   «Grabar» es el panel completo (muestreo, GPS, lista de grabaciones,
   retención y descarga CSV); el botón de Tiempo real es un atajo para
   empezar/parar sin cambiar de pestaña y muestra el contador de muestras.
   Mejora de UX propuesta: cuando hay grabación en curso, el atajo debe
   mostrar «Detener» y un enlace a la pestaña; y en la pestaña, el botón debe
   llamarse igual («Iniciar/Detener grabación»).

---

## 14. Pruebas obligatorias

1. **Aislamiento**: un usuario de la organización A no puede leer ni escribir
   datos de B, ni con `org_id` manipulado en el cuerpo.
2. **Roles**: matrices de permitido/denegado para owner, admin, técnico,
   recepción y customer.
3. **Costos**: solo autor/admin editan o borran; cada cambio genera auditoría.
4. **Purga**: solo admin, rango correcto, auditoría y datos fuera del rango
   intactos.
5. **Sincronización**: idempotencia con `op_id` repetido; conflictos por
   `rev`; tombstones; cursor sin saltos; snapshot completo.
6. **Offline**: crear datos sin red, recargar, recuperar red y verificar orden
   y ausencia de duplicados.
7. **Retención**: reloj simulado para 15 días, prórroga, aviso y purga.
8. **Unidades**: conversiones km/mi, L/gal, consumo y dinero sin pérdidas.
9. **Fotos**: mime inválido, tamaño excedido, hash duplicado y descarga.
10. **Correo**: cola, reintentos, límite diario y plantilla.
11. **Migración**: datos antiguos → nuevo esquema, con respaldo y sin pérdida.
12. **Carga**: 24 organizaciones, 1.440 vehículos y 10.000 grabaciones.

Herramientas: `node --test`, Playwright para la PWA, `k6` para carga y pruebas
de integración contra una instancia OpenFusionAPI de QA.

---

## 15. Decisiones pendientes

No bloquean la Fase 1, pero sí la Fase 5:

1. Precios y límites definitivos de cada plan.
2. ¿Los planes se cobran por organización (propuesta) o por ubicación?
3. Proveedor de pago: Stripe, Payphone, Kushki, Datafast u otro.
4. Política de prueba: 14 días, 30 días o plan Free permanente.
5. Dominio definitivo del SaaS y del correo.
6. ¿Se ofrece correo transaccional propio o se deja Gmail al inicio?
7. ¿La PWA personal tendrá cuenta opcional o el emparejamiento usa solo el
   código del taller?

Mientras se deciden, el esquema y la enforcement se implementan con los valores
provisionales de la sección 3.3.

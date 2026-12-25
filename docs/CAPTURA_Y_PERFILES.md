# Captura de ECUs no soportadas y perfiles publicables

Cómo pasa un vehículo que la app no conoce hasta tener su perfil calibrado, sin
que el usuario tenga que actualizar la aplicación ni enviar datos a un servidor.

```
usuario (PWA)                 desarrollador (laboratorio)
─────────────                 ──────────────────────────
conecta y falla  ──┐
                   │  1. modo captura → JSON
                   └──────────────►  2. tools/capture-lab → replay + borrador
                                     3. calibrar offsets/escalas (manual)
                                     4. publicar ecu-catalog.json
                   ┌──────────────  5. la PWA lo descarga al arrancar
usuario reintenta ◄┘     (sin red: copia local → catálogo de la app)
   │
   └─ si sigue fallando: nueva captura con `supersedes`… (refinar)
```

## 1. Captura (usuario, en la PWA)

Pestaña **ECU** → tarjeta *Vehículo no soportado*:

1. **Iniciar captura** — se puede activar *antes* de conectar: el arranque del
   adaptador (`ATZ`, búsqueda de protocolo, sesión) también es diagnóstico.
2. **Ejecutar descubrimiento** — secuencia acotada y de solo lectura
   (`runDiscovery()` en `packages/core/src/capture.js`): adaptador, PIDs OBD2,
   los que la propia ECU declara en `0100`, servicios KWP (`1081`, `1A81`,
   `1800FF00`, `13FF`, `17FF00`, `2101`–`2103`). Nunca envía comandos de
   escritura. Tope de 90 s.
3. Anotar el **estado del motor** en cada pasada (contacto ON, ralentí,
   acelerón, motor apagado): la calibración necesita valores de referencia en
   estados distintos, igual que se hizo con el SIM2K-33.
4. **Detener** y **Descargar archivo** → `obdii-capture-<fecha>-<id>.json`.

Límites por defecto (`CAPTURE_LIMITS`): 2000 comandos o 5 min. Al alcanzarlos
la captura se detiene sola y se avisa.

**Privacidad:** el VIN (`0902`, `1A90`) y el número de serie (`1A8C`, `1A87`)
se **anonimizan por defecto**; hay una casilla explícita para incluirlos. Los
números de pieza y versiones (`1A86`, `1A91`, `1A9B`) no son personales y son
justo lo que sirve para identificar la ECU: no se tocan. Nada se sube a ningún
servidor: el archivo viaja por correo o mensajería.

El bundle lleva: `type/version/captureId`, versión de app, datos del adaptador
(`ATDP`, modo), perfil usado, vehículo (marca/modelo/año/país/motor/notas, los
rellena el usuario), resumen por estado y por comando, DTCs, identificación de
la ECU y los **fotogramas**: `cmd`, `rx` (respuesta en bruto, *antes* de
normalizar, con cabeceras KWP si `ATH1`), `data` (lo que decodificó la app, solo
cuando difiere), `ms`, `status`, `timeout`/`error`, `mode`, `protocol` y `marker`.

## 2. Laboratorio (desarrollador)

```bash
node tools/capture-lab/index.js captura.json            # resumen
node tools/capture-lab/index.js captura.json --replay   # reproduce la ECU
node tools/capture-lab/index.js captura.json --draft    # borrador de perfil
PROFILE=SIM2K_33 node tools/capture-lab/index.js captura.json --replay
```

- `--replay` reconstruye la ECU con `SimTransport` a partir de los fotogramas y
  ejecuta una sesión real (DTCs, tiempo real, identificación): confirma que la
  captura es usable **sin el vehículo**.
- `--draft` deduce protocolo (`ATSP`), cabecera (`AT SH`), sesiones (`10xx` con
  respuesta `50…`) y bloques (`21xx`), y emite:
  - un **perfil** con `extends: 'GENERAL'`, y
  - un **catálogo** publicable con los bloques ya namespaces
    (`<PERFIL>_B01`) pero `fields: []`.

**La calibración sigue siendo manual a propósito.** `--draft` también vuelca los
bytes crudos por estado (`blockDumps`): se comparan con valores conocidos
(RPM con el tacón, velocidad con GPS, temperatura con el refrigerante frío/caliente)
para asignar `byte`, `type` (`u8`/`le16`/`be16`), `scale`, `offset` y `round` a
cada campo. Es el mismo método documentado en `packages/core/src/ecu-profiles.js`.

## 3. Publicar

```bash
node tools/capture-lab/index.js captura.json --draft --out ecu-catalog.json
# …calibrar los fields de los bloques a mano…
node tools/capture-lab/index.js ecu-catalog.json     # valida antes de publicar
```

El catálogo se sirve como **`ecu-catalog.json` estático junto a la PWA** (misma
origen, sin CORS ni backend). Formato (`parseCatalog` en
`packages/core/src/profile-catalog.js`):

```json
{
  "type": "obdii-ecu-catalog",
  "version": 1,
  "updatedAt": "…",
  "blocks":  { "<CLAVE_BLOQUE>": { "id": "01", "command": "2101", "length": 78, "fields": [ … ] } },
  "profiles": { "<CLAVE_PERFIL>": { "name": "…", "extends": "GENERAL", "protocol": {…}, "header": "…", "sessions": […], "dataBlocks": […], "revision": 1 } }
}
```

Reglas de fusión (`registerCatalog`):

- **Solo datos**: el JSON no lleva funciones, así que un catálogo remoto no
  puede ejecutar código. Todo se valida contra un esquema estricto y lo
  inválido se rechaza con motivo.
- Los perfiles/bloques **incluidos en la app no se pisan**: el código está
  revisado. Un remoto solo puede mejorar uno existente subiendo su `revision`.
- Las claves de bloque van namespaces por perfil: dos ECUs distintas pueden tener
  un "bloque 01" con otro layout y `KWP_DATA_BLOCKS` es global.
- Un `extends` inexistente o un bloque rechazado descartan el perfil (o el
  bloque), en vez de decodificar con la fórmula de otra ECU.

## 4. La PWA lo recupera

`packages/ui/src/ecu-catalog.js` descarga el catálogo al arrancar
(`cache: 'no-store'`, 6 s de timeout) y lo fusiona en los catálogos del core.
Cascada de respaldos: **remoto → copia en `localStorage` (14 días) → catálogo
incluido en la app**. Cualquier fallo degrada al siguiente escalón: la app nunca
se queda sin perfiles. Si el catálogo añade o revisa algo, se recarga el
desplegable de perfiles.

Solo se hace en clientes que resuelven perfiles en el navegador
(`capabilities.localProfiles`): la PWA (Web Serial) y el panel del ESP32. En el
cliente remoto los perfiles los da el servidor.

## Refinamiento iterativo (`supersedes`)

Cada bundle lleva una `lineage` que enlaza las capturas del **mismo vehículo**:

```json
"lineage": { "id": "lin-…", "attempt": 2, "supersedes": "cap-… (la anterior)" }
```

- `id`: agrupa todos los intentos de ese auto.
- `attempt`: nº de captura de la serie (1 = primera).
- `supersedes`: `captureId` de la captura anterior, para que el desarrollador
  vea qué mejora cada archivo cuando el usuario vuelve a intentarlo.

La clave del vehículo es `marca|modelo|año|país|motor` normalizada
(`vehicleKey()`); sin datos de vehículo se agrupa bajo `desconocido`. El estado
se guarda en el dispositivo (localStorage en la PWA/ESP32) vía
`createLineageStore()`; el core solo aporta la lógica pura
(`nextCaptureLineage()`). El laboratorio muestra la serie en el resumen.

## Servidor local (`apps/server`)

El servidor expone la captura con las mismas garantías (solo lectura, sin PIN):

| Ruta | Qué hace |
| --- | --- |
| `GET /api/capture/status` | estado (activo, fotogramas, truncado) |
| `POST /api/capture/start` / `stop` | arma/detiene el grabador |
| `POST /api/capture/mark` | anota el estado del motor |
| `POST /api/capture/discover` | descubrimiento acotado |
| `POST /api/capture/bundle` | devuelve el JSON para descargar |

El progreso se difunde por SSE (`event: capture`), igual que el resto. El
`RemoteClient` tiene los métodos homónimos y la PWA servida por el servidor
muestra la misma tarjeta. La trazabilidad la gestiona el navegador
(localStorage), no el servidor.

> El descubrimiento por HTTP puede tardar hasta el presupuesto (90 s); en la
> PWA (Web Serial) corre en el proceso y no tiene ese límite.

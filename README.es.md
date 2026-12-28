# OBD2Workshop

**Plataforma open-source y autoalojada para talleres OBD2** — diagnóstico vehicular, gestión de taller, PWAs offline y MCP/API para agentes de IA.

> [English (primary)](README.md) · Español

[![Licencia: LGPL v3](https://img.shields.io/badge/licencia-LGPL--3.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933)](package.json)
[![Docker](https://img.shields.io/badge/deploy-Docker-2496ED)](docker-compose.yml)
[![Heroku](https://img.shields.io/badge/deploy-Heroku-430098)](app.json)
[![PWA](https://img.shields.io/badge/PWA-instalable-5A0FC8)](https://rdsslab.github.io/obd2-garage/)

<p align="center">
  <img src="docs/images/landing.png" alt="OBD2Workshop inicio" width="900">
</p>

OBD2Workshop (repo: `obd2-garage`) une dos cosas que normalmente están separadas: **diagnóstico OBD2 real** (ELM327/KWP2000) y **operación de taller** (vehículos, clientes, libro de servicio, costos, recordatorios, multiusuario y auditoría). Se ejecuta como stack autoalojado sobre OpenFusionAPI, con una PWA de taller instalable, una PWA personal de diagnóstico y un endpoint MCP nativo para automatización/agentes.

## Por qué

Los talleres y flotas necesitan más que un lector de códigos: necesitan historial del vehículo, trazabilidad, captura offline y forma de automatizar. Las apps OBD2 para aficionados son buenas en datos en vivo pero no en flujo de taller; los sistemas de mantenimiento son buenos en registros pero no en diagnóstico real. OBD2Workshop cierra esa brecha: **privado, autoalojado y extensible**.

## Para quién

- **Talleres / cadenas (principal):** organizaciones con sedes, roles, auditoría, libro de servicio, diagnóstico, recordatorios.
- **Flotas / operación:** historial compartido, control de costos, sincronización, API/MCP.
- **Técnicos y usuarios avanzados:** diagnóstico ELM327/KWP2000, sensores en vivo, DTC, reportes CSV/HTML.

## Qué incluye

| Superficie | Qué hace | Dónde |
|---|---|---|
| **PWA de taller** (Svelte) | Vehículos, clientes, combustible/gastos/mantenimiento, diagnóstico, recordatorios, cola offline + sync | `/garage-admin/` |
| **PWA personal OBD2** (instalable) | Conexión al ELM327 (Web Serial), datos en vivo, DTC, bitácora, reportes — funciona en GitHub Pages | https://rdsslab.github.io/obd2-garage/ |
| **Backend OpenFusionAPI** | 96 endpoints nativos, auth/alcance por organización, 2 bases, consola admin | `/api/obd2-garage/<recurso>/prd` + `/openfusionapi/` |
| **MCP** | Servidor MCP nativo para agentes de IA (43 herramientas) | `POST /api/obd2-garage/mcp/server/prd` |
| **CLI / servidor local** | Terminal + servidor web local para ELM327 por serial/Bluetooth | `npm start` / `npm run server` |

<p align="center">
  <img src="docs/images/garage-login.png" alt="Ingreso PWA taller" width="420">
  <img src="docs/images/pwa-desktop.png" alt="PWA personal OBD2" width="420">
</p>

## Características clave

- **Diagnóstico OBD2/KWP2000 real:** ELM327, modos OBD2 estándar, KWP2000 (init rápida/5 baudios), perfiles ECU (SIM2K-33 incluido), sensores en vivo, lectura/borrado de DTC con explicación en español y reporte HTML.
- **Gestión de taller:** organizaciones + sedes, miembros/roles (`owner/admin/technician/reception/customer`), clientes, vehículos, combustible, gastos, planes/registros de mantenimiento, recordatorios.
- **Offline-first:** la PWA de taller encola cambios localmente (idempotente por `op_id`) y sincroniza al volver la red; caché local por organización.
- **Multitenant y auditable:** toda mutación de negocio queda auditada; acceso por organización; dos bases PostgreSQL separadas (plataforma + taller).
- **MCP para agentes:** conecta agentes de IA a la API del taller mediante MCP nativo de OpenFusionAPI.
- **Autoalojado:** Docker Compose (2 Postgres) o Heroku (container). Sin dependencia de un SaaS externo.
- **PWA personal sin backend:** instalable, se conecta directo al adaptador por Web Serial (Chrome/Edge/Android). Tus datos quedan en tu dispositivo salvo que decidas vincularlos.
- **Interfaz bilingüe (ES/EN)** en el panel de diagnóstico.

## Inicio rápido (stack del taller, autoalojado)

Requisitos: Docker + Docker Compose.

```bash
git clone https://github.com/rdsslab/obd2-garage.git
cd obd2-garage
cp .env.example .env   # define GARAGE_JWT_KEY / GARAGE_JOB_TOKEN / contraseñas
docker compose up --build
```

Luego abre:

- Inicio: `http://localhost:8787/`
- PWA de taller: `http://localhost:8787/garage-admin/`
- Consola admin: `http://localhost:8787/openfusionapi/`
- Salud: `http://localhost:8787/api/obd2-garage/health/prd`

Seed demo (idempotente): `demo@taller.local` / `Taller2026!` (`GARAGE_SEED_DEMO=true` por defecto en compose).

> El stack levanta dos PostgreSQL: `openfusionapi` (plataforma) y `garage` (datos del taller). El bootstrap restaura la app y ejecuta migraciones automáticamente.

## PWA personal de diagnóstico (sin servidor)

Es la forma más rápida de probar OBD2Workshop con un adaptador ELM327 real:

- **Úsala ahora (instalable):** https://rdsslab.github.io/obd2-garage/
- Empareja el ELM327 por Bluetooth/USB, abre la app en **Chrome/Edge**, elige el adaptador (Web Serial) y conecta.

<p align="center">
  <img src="docs/images/pwa-live-es.png" alt="Panel de sensores OBD2 en vivo" width="900">
</p>

*Tablero de sensores en tiempo real con datos de capturas reales del SIM2K-33 (RPM, temperatura de refrigerante, voltaje de batería, acelerador, MAP, sensor O2, corrección de mezcla, etc.).*

Build/serve local:

```bash
npm install
npm run pwa          # build + serve en http://localhost:5173
```

Nota: Web Serial funciona en Chrome/Edge (escritorio + Android). Para Bluetooth clásico/RFCOMM en Linux, usa el modo servidor (`npm run server -- --com /dev/rfcomm0`) o un ELM327 USB. Ver [docs/ESTADO_Y_PASOS.md](docs/ESTADO_Y_PASOS.md).

## Servidor local (diagnóstico en red)

```bash
npm install
npm run server -- --sim               # simulación (sin auto)
npm run server -- --com /dev/ttyUSB0  # adaptador real
```

## MCP (agentes de IA)

```bash
curl -X POST http://localhost:8787/api/obd2-garage/mcp/server/prd \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Documentación

- [Arquitectura (fuente de verdad)](docs/ARQUITECTURA_SAAS.md)
- [Operación / despliegue](docs/OPERATIONS.md)
- [Plan de integración OpenFusionAPI](docs/PLAN_INTEGRACION_OPENFUSIONAPI.md)
- [Estado y pasos en Linux](docs/ESTADO_Y_PASOS.md)
- [Capturas y perfiles ECU](docs/CAPTURA_Y_PERFILES.md)

## Seguridad y privacidad

- Autoalojado: tus datos quedan en tu infraestructura.
- Dos bases separadas (plataforma vs datos del taller).
- Autorización por organización; tokens `X-Garage-Token`; mapeo 401→403 para no activar lockout de plataforma.
- La PWA personal es local-first; solo habla con un servidor si el usuario lo vincula.
- Sin telemetría en el núcleo.

Reporta vulnerabilidades de forma responsable: [SECURITY.md](SECURITY.md).

## Licencia

[LGPL-3.0-or-later](LICENSE). Copyright (c) RDSS Lab / colaboradores.

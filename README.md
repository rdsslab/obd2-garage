# OBD2Workshop

**Open-source, self-hosted OBD2 workshop platform** — vehicle diagnostics, shop management, offline PWAs, and MCP/API for AI agents.

> English (primary) · [Español](README.es.md)

[![License: LGPL v3](https://img.shields.io/badge/license-LGPL--3.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933)](package.json)
[![Docker](https://img.shields.io/badge/deploy-Docker-2496ED)](docker-compose.yml)
[![Heroku](https://img.shields.io/badge/deploy-Heroku-430098)](app.json)
[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8)](https://rdsslab.github.io/obd2-garage/)

<p align="center">
  <img src="docs/images/landing.png" alt="OBD2Workshop landing" width="900">
</p>

OBD2Workshop (repo: `obd2-garage`) combines two things that are usually separate: **real OBD2 diagnostics** (ELM327/KWP2000) and **workshop operations** (vehicles, customers, service book, costs, reminders, multi-user, audit). It runs as a self-hosted stack on OpenFusionAPI, with an installable workshop PWA, a personal diagnostic PWA, and a native MCP endpoint for agent/automation workflows.

## Why

Workshops and fleets need more than a code reader: they need vehicle history, who did what, offline capture, and a way to automate. DIY OBD apps are great at live data but not at shop workflows; maintenance trackers are great at records but not at real diagnostics. OBD2Workshop is built to close that gap — **privacy-first, self-hosted, and extensible**.

## Who it’s for

- **Workshops / service chains (primary):** multi-location organizations, roles, audit trail, service book, diagnostics, reminders, billing hooks.
- **Fleet / operations teams:** shared vehicle history, cost control, sync, API/MCP automation.
- **Technicians & power users:** real ELM327/KWP2000 diagnostics, live sensors, DTC reports, CSV/log capture.

## What you get

| Surface | What it does | Where |
|---|---|---|
| **Workshop PWA** (Svelte) | Vehicles, customers, fuel/expenses/maintenance, diagnostics, reminders, offline queue + sync | `/garage-admin/` |
| **Personal OBD2 PWA** (installable) | Connect to ELM327 (Web Serial), live data, DTCs, fuel log, reports — works on GitHub Pages | https://rdsslab.github.io/obd2-garage/ |
| **OpenFusionAPI backend** | 96 native endpoints, auth/org scoping, 2-DB model, admin GUI | `/api/obd2-garage/<resource>/prd` + `/openfusionapi/` |
| **MCP** | Native MCP server for AI agents/tools (43 tools) | `POST /api/obd2-garage/mcp/server/prd` |
| **CLI / local server** | Terminal + local web server for ELM327 over serial/Bluetooth | `npm start` / `npm run server` |

<p align="center">
  <img src="docs/images/garage-login.png" alt="Workshop PWA login" width="420">
  <img src="docs/images/pwa-desktop.png" alt="Personal OBD2 PWA" width="420">
</p>

## Key features

- **Real OBD2/KWP2000 diagnostics:** ELM327, standard OBD2 modes, KWP2000 fast/5-baud init, custom ECU profiles (SIM2K-33 included), live sensors, DTC read/clear with Spanish explanations and HTML report.
- **Workshop management:** organizations + locations, members/roles (`owner/admin/technician/reception/customer`), customers, vehicles, fuel entries, expenses, maintenance plans/records, reminders.
- **Offline-first sync:** workshop PWA queues mutations locally (idempotent `op_id`) and syncs when online; per-org local cache for reads.
- **Multi-tenant & auditable:** every business mutation audited; org-scoped access; two separate PostgreSQL databases (platform + garage).
- **MCP for agents:** connect AI agents to the workshop API through OpenFusionAPI’s native MCP (tools/list, schema-aware).
- **Self-hosted:** Docker Compose (2 Postgres) or Heroku container stack. No vendor lock-in.
- **Personal PWA, no backend required:** installable, connects directly to the adapter via Web Serial (Chrome/Edge/Android). Your data stays on your device unless you choose to sync.
- **Bilingual UI (ES/EN)** in the diagnostic panel; project docs in English and Spanish.

## Quick start (self-hosted workshop stack)

Requirements: Docker + Docker Compose.

```bash
git clone https://github.com/rdsslab/obd2-garage.git
cd obd2-garage
cp .env.example .env   # set GARAGE_JWT_KEY / GARAGE_JOB_TOKEN / passwords
docker compose up --build
```

Then open:

- Landing: `http://localhost:8787/`
- Workshop PWA: `http://localhost:8787/garage-admin/`
- Admin GUI: `http://localhost:8787/openfusionapi/`
- Health: `http://localhost:8787/api/obd2-garage/health/prd`

Demo seed (idempotent): `demo@taller.local` / `Taller2026!` (set `GARAGE_SEED_DEMO=true`, the default in compose).

> The stack brings up two PostgreSQL databases: `openfusionapi` (platform) and `garage` (workshop data). The bootstrap restores the app backup and runs migrations automatically.

## Personal diagnostic PWA (no server)

The personal PWA is the fastest way to try OBD2Workshop with a real ELM327 adapter:

- **Use it now (installable):** https://rdsslab.github.io/obd2-garage/
- Pair your ELM327 over Bluetooth/USB, open the app in **Chrome/Edge**, pick the adapter (Web Serial), and connect.

<p align="center">
  <img src="docs/images/pwa-live.png" alt="Live OBD2 sensors dashboard" width="900">
</p>

*Live sensor dashboard with real SIM2K-33 capture data (RPM, coolant temperature, battery voltage, throttle, MAP, O2 sensor, fuel trims, etc.).*

Local build/serve:

```bash
npm install
npm run pwa          # build + serve at http://localhost:5173
```

Notes: Web Serial works on Chrome/Edge (desktop + Android). For Linux classic Bluetooth/RFCOMM, prefer the local server mode (`npm run server -- --com /dev/rfcomm0`) or a USB ELM327. See [docs/ESTADO_Y_PASOS.md](docs/ESTADO_Y_PASOS.md).

## Local server (diagnostic, LAN)

Connect the laptop to the ELM327 and serve the UI to phones/tablets on the same network:

```bash
npm install
npm run server -- --sim             # simulation (no car)
npm run server -- --com /dev/ttyUSB0  # real adapter
```

## MCP (AI agents)

The workshop API exposes a native MCP endpoint:

```bash
curl -X POST http://localhost:8787/api/obd2-garage/mcp/server/prd \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

The MCP surface is generated from the endpoint manifest (read-capable tools). Combine it with OpenFusionAPI’s admin/MCP features for agent-driven workflows.

## Architecture

```text
┌──────────────────────────────┐      ┌───────────────────────────┐
│  Personal OBD2 PWA (GitHub)  │      │   Workshop PWA (Svelte)   │
│  Web Serial / ELM327         │      │   /garage-admin/ offline  │
└──────────────┬───────────────┘      └─────────────┬─────────────┘
               │  (optional link/sync)              │ HTTPS (same origin)
               └──────────────┐  ┌──────────────────┘
                              ▼  ▼
                    ┌──────────────────────────┐
                    │      OpenFusionAPI       │  /openfusionapi/ (admin)
                    │  app: obd2-garage (96)   │  /api/obd2-garage/*/prd
                    │  MCP: /mcp/server/prd    │
                    └───────┬──────────┬───────┘
                            │          │
                 ┌──────────▼──┐  ┌────▼──────────┐
                 │ platform DB │  │  garage DB    │
                 │ (Postgres)  │  │  (Postgres)  │
                 └─────────────┘  └───────────────┘
```

Core domain logic lives in `packages/garage-core/src/app/` (portable, tested). The OpenFusionAPI app packages it as native endpoints (`apps/obd2-garage`).

## Repository layout

- `packages/core` — OBD2/KWP2000/ELM327 engine (platform-agnostic)
- `packages/garage-core` — workshop domain (schema, sync, roles, audit)
- `packages/ui` — shared web UI (diagnostic panel)
- `apps/garage-admin` — workshop PWA (Svelte)
- `apps/pwa` — personal diagnostic PWA (GitHub Pages)
- `apps/server` — local LAN server
- `apps/cli` — terminal client
- `apps/obd2-garage` — OpenFusionAPI app (build/manifest/install)
- `firmware/esp32-elm327` — ESP32 experiment (experimental/frozen)

## Documentation

- [Architecture (source of truth)](docs/ARQUITECTURA_SAAS.md)
- [Operations / deploy / runbook](docs/OPERATIONS.md)
- [Integration plan (OpenFusionAPI)](docs/PLAN_INTEGRACION_OPENFUSIONAPI.md)
- [Status & Linux steps](docs/ESTADO_Y_PASOS.md)
- [Captures & ECU profiles](docs/CAPTURA_Y_PERFILES.md)

## Security & privacy

- Self-hosted: your data stays on your infrastructure.
- Two separate databases (platform vs workshop data).
- Org-scoped auth; garage tokens accepted as `X-Garage-Token`; 401 mapped to 403 to avoid platform lockout side effects.
- Personal PWA is local-first; it only talks to a server if the user explicitly links it.
- No telemetry in the core.

See the hardening notes in `docs/ARQUITECTURA_SAAS.md` and `docs/OPERATIONS.md`. Report vulnerabilities responsibly (see [SECURITY.md](SECURITY.md)).

## Roadmap (high level)

- [x] OBD2/KWP2000 core + CLI + local server + personal PWA
- [x] Workshop domain (multi-tenant, sync, audit, roles)
- [x] OpenFusionAPI native app + MCP + Docker/Heroku
- [x] Svelte workshop PWA (offline)
- [ ] Playwright e2e suite (CI)
- [ ] Public demo environment
- [ ] More ECU profiles / vehicle compatibility matrix
- [ ] Billing provider integration (Stripe outside sandbox)
- [ ] Mobile packaging / native Bluetooth options

## Contributing

Contributions are welcome — ECU profiles, adapter compatibility reports, docs, tests, and UX. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[LGPL-3.0-or-later](LICENSE). Copyright (c) RDSS Lab / contributors.

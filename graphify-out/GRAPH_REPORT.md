# Graph Report - OBDII_cli  (2026-11-29)

## Corpus Check
- 131 files · ~90,545 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: (none) 1, .webmanifest 1, .ini 1)

## Summary
- 1184 nodes · 2474 edges · 61 communities (46 shown, 15 thin omitted)
- Extraction: 93% EXTRACTED · 7% INFERRED · 0% AMBIGUOUS · INFERRED: 173 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Alerts UI
- CLI Application
- OBD Session
- Trip Recording
- ESP32 ELM Link
- ELM327 Core
- Alert Engine
- Local Web Server
- ESP32 Settings
- ESP32 Event Bus
- ESP32 Mock Server
- ESP32 Bluetooth Task
- Remote Web Client
- PWA Assets and Sound
- OBD Text Utilities
- GPS Speed Calibration
- Server Trip Files
- Charts UI Tests
- ESP32 Main and Config
- ESP32 Web API
- KWP 2101 Decode
- Project Documentation
- Auth and Sessions
- CLI Package
- PWA Package
- Server Package
- ELM Status Model
- Root Workspace
- Simulated Transport
- ESP32 Web Build
- UI Package
- OBD Text Tests
- ELM Link Jobs
- CSV and GPS Utils
- PWA Build
- Serial Node Transport
- ELM Link Commands
- Mock WebSocket Bridge
- Core Package
- Serial Node Package
- Login Guard
- Diagnostics Service
- Direct Client Tests
- Icons and CI Workflow
- Web Serial Package
- Bluetooth State
- Scan Devices
- Web Bridge Helpers
- Core Tests
- Session Tests
- DTC and GPS Tests
- Trip Log Utilities
- Speed Spike Filter
- Sound Playback
- Mock ECU Actions
- Alert Phase Enum
- WebSocket Bridge Handler
- SIM2K-33 Research Backlog

## God Nodes (most connected - your core abstractions)
1. `ElmLink` - 83 edges
2. `t()` - 42 edges
3. `ELM327` - 37 edges
4. `startApp()` - 37 edges
5. `ObdSession` - 29 edges
6. `startCharts()` - 28 edges
7. `startAlerts()` - 26 edges
8. `RemoteClient` - 24 edges
9. `AlertEngine` - 23 edges
10. `DirectClient` - 23 edges

## Surprising Connections (you probably didn't know these)
- `ESP32 Phase 3 Non-blocking Alerts` --references--> `decode2101()`  [INFERRED]
  docs/ESTADO_Y_PASOS.md → firmware/esp32-elm327/lib/kwp_decode/src/kwp_decode.cpp
- `DTC Report 2026-04-28 18:53:13` --references--> `generateHTMLReport()`  [INFERRED]
  dtc_report_2026-04-28T18-53-13-577Z.html → packages/core/src/dtc-database.js
- `UI App Icon SVG` --conceptually_related_to--> `Shared Web Dashboard`  [INFERRED]
  packages/ui/src/icon.svg → README.md
- `DTC Report 2026-04-28 18:44:32` --references--> `generateHTMLReport()`  [INFERRED]
  dtc_report_2026-04-28T18-44-32-825Z.html → packages/core/src/dtc-database.js
- `DTC Report 2026-04-28 18:53:26` --references--> `generateHTMLReport()`  [INFERRED]
  dtc_report_2026-04-28T18-53-26-527Z.html → packages/core/src/dtc-database.js

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Shared Core Across Platforms** — packages_core_src_elm327, packages_core_src_session, packages_core_src_ecu_profiles, packages_core_src_diagnostics, apps_server_src_server, packages_ui_src_app, packages_ui_src_main_esp32 [INFERRED 0.85]

## Communities (61 total, 15 thin omitted)

### Community 0 - "Alerts UI"
Cohesion: 0.05
Nodes (103): defaultAlertConfig(), esc(), ICON, load(), PARAM_EN, save(), SEV_KEY, sevText() (+95 more)

### Community 1 - "CLI Application"
Cohesion: 0.06
Nodes (72): ask(), bar(), BAR_SCALE, buildLiveSampler(), C, clearDTCs(), clearScreen(), connectToDevice() (+64 more)

### Community 2 - "OBD Session"
Cohesion: 0.06
Nodes (15): ObdSession, sleep(), DirectClient, Esp32Client, CLOSE_BUSY, CLOSE_NO_ADAPTER, CLOSE_TAKEN, closeText() (+7 more)

### Community 3 - "Trip Recording"
Cohesion: 0.09
Nodes (8): attachTripRecorder(), TripRecorder, IdbTripStore, req2p(), tx2p(), download(), LocalTrips, ServerTrips

### Community 4 - "ESP32 ELM Link"
Cohesion: 0.05
Nodes (32): ElmLink, alertCooldownUntilMs_, alertKwpInitTried_, alertNextMs_, alertPhase_, alertsEnabled_, beepDurMs_, beepNextMs_ (+24 more)

### Community 5 - "ELM327 Core"
Cohesion: 0.19
Nodes (3): ELM327, sleep(), session()

### Community 6 - "Alert Engine"
Cohesion: 0.13
Nodes (10): ALERT_DEFS, ALERT_IDS, AlertEngine, fieldValue(), fmt(), mergeAlertConfig(), SEVERITIES, ecu() (+2 more)

### Community 7 - "Local Web Server"
Cohesion: 0.10
Nodes (26): args, broadcast(), checkPin(), CLEAR_PIN, clearDtcs(), CORE_DIR, DEFAULT_LOGS_DIR, __dirname (+18 more)

### Community 8 - "ESP32 Settings"
Cohesion: 0.11
Nodes (19): checkPassword(), load(), randomHex(), save(), setPassword(), Settings, alertsEnabled, apPass (+11 more)

### Community 9 - "ESP32 Event Bus"
Cohesion: 0.12
Nodes (10): EventBus, lastId_, mtx_, scanDirty_, stateDirty_, LogLine, id, level (+2 more)

### Community 10 - "ESP32 Mock Server"
Cohesion: 0.11
Nodes (24): RFC-6455, authed(), body(), cfg, checkCommand(), cookieOf(), devices, emit() (+16 more)

### Community 13 - "PWA Assets and Sound"
Cohesion: 0.12
Nodes (12): dist, MIME, port, BEEPS, PHRASES, VOICES, api(), form() (+4 more)

### Community 14 - "OBD Text Utilities"
Cohesion: 0.23
Nodes (18): checkCommand(), cleanResponse(), decodeKwpFrames(), extractVersion(), hexBytes(), isElmError(), isHexChar(), isInfoLine() (+10 more)

### Community 15 - "GPS Speed Calibration"
Cohesion: 0.17
Nodes (11): haversineM(), linearFit(), median(), pearson(), robustFit(), SPEED_BYTE, SPEED_FIELD, SpeedCalibrator (+3 more)

### Community 16 - "Server Trip Files"
Cohesion: 0.16
Nodes (7): makeServerRecorder(), TRIP_ID_RE, TripFiles, parseTripJsonl(), tripIdFor(), tripSummary(), tripToCSV()

### Community 17 - "Charts UI Tests"
Cohesion: 0.13
Nodes (4): El, LIVE_FIELDS, ORDER, TRIP_CSV

### Community 18 - "ESP32 Main and Config"
Cohesion: 0.15
Nodes (4): checkFactoryReset(), loop(), setup(), startAccessPoint()

### Community 19 - "ESP32 Web API"
Cohesion: 0.25
Nodes (12): authed(), begin(), guarded(), param(), queued(), redirect(), sendAsset(), sendError() (+4 more)

### Community 20 - "KWP 2101 Decode"
Cohesion: 0.15
Nodes (12): decode2101(), EngineData, coolantTemp, engineState, rpm, throttle, valid, voltage (+4 more)

### Community 21 - "Project Documentation"
Cohesion: 0.12
Nodes (18): ESP32 Verification Note, ESP32 Phase 2 WebSocket Bridge Decision, ESP32 Phase 3 Non-blocking Alerts, Linux Setup and rfcomm Instructions, Project Status and Roadmap (ESTADO_Y_PASOS), ESP32 ELM327 Firmware README, ESP32 Web Security Model, ESP32 WebSocket-to-Bluetooth Bridge (+10 more)

### Community 22 - "Auth and Sessions"
Cohesion: 0.21
Nodes (8): cookieValue(), digestEq(), SessionTable, s_, ttl_, Slot, lastSeen, token

### Community 23 - "CLI Package"
Cohesion: 0.12
Nodes (16): bin, obdii-cli, dependencies, @obdii/core, @obdii/serial-node, description, @obdii/core, @obdii/serial-node (+8 more)

### Community 24 - "PWA Package"
Cohesion: 0.12
Nodes (16): dependencies, @obdii/core, @obdii/ui, @obdii/web-serial, description, @obdii/core, @obdii/ui, @obdii/web-serial (+8 more)

### Community 25 - "Server Package"
Cohesion: 0.12
Nodes (16): dependencies, @obdii/core, @obdii/serial-node, @obdii/ui, description, @obdii/core, @obdii/serial-node, @obdii/ui (+8 more)

### Community 26 - "ELM Status Model"
Cohesion: 0.12
Nodes (17): ElmStatus, alert, alertsEnabled, autoReconnect, bt, busy, buzzerEnabled, ecu (+9 more)

### Community 27 - "Root Workspace"
Cohesion: 0.12
Nodes (16): author, description, license, name, private, scripts, cli, esp32:mock (+8 more)

### Community 28 - "Simulated Transport"
Cohesion: 0.22
Nodes (6): CAPTURE_18, CAPTURE_2101_ENGINE_OFF, hexToBytes(), kwpFrame(), SimTransport, toHex()

### Community 29 - "ESP32 Web Build"
Cohesion: 0.20
Nodes (12): appIndexHtml(), buildAssets(), bundleEsp32Js(), cBytes(), cString(), FW, gz(), HERE (+4 more)

### Community 30 - "UI Package"
Cohesion: 0.14
Nodes (13): dependencies, @obdii/core, @obdii/web-serial, description, @obdii/core, @obdii/web-serial, license, name (+5 more)

### Community 31 - "OBD Text Tests"
Cohesion: 0.15
Nodes (5): CommandCheck, ok, reason, test_allowlist(), test_normalize()

### Community 32 - "ELM Link Jobs"
Cohesion: 0.15
Nodes (13): Job, arg, arg2, arg3, type, JobType, J_CMD, J_CONNECT (+5 more)

### Community 33 - "CSV and GPS Utils"
Cohesion: 0.26
Nodes (10): KNOWN, parseTripCsv(), sensorColumn(), splitCsvLine(), TIME_COLS, GPS_MAX_AGE_MS, GPS_MIN_KMH, numberOrNull() (+2 more)

### Community 34 - "PWA Build"
Cohesion: 0.17
Nodes (10): assets, dist, files, hash, here, importMap, root, size (+2 more)

### Community 35 - "Serial Node Transport"
Cohesion: 0.17
Nodes (4): makeTransport(), describePort(), NodeSerialTransport, serialport

### Community 37 - "Mock WebSocket Bridge"
Cohesion: 0.35
Nodes (4): bridgeEnd(), bridgeOpen(), o, MiniWs

### Community 38 - "Core Package"
Cohesion: 0.18
Nodes (10): description, exports, license, main, name, private, scripts, test (+2 more)

### Community 39 - "Serial Node Package"
Cohesion: 0.18
Nodes (10): dependencies, serialport, description, exports, license, main, name, private (+2 more)

### Community 40 - "Login Guard"
Cohesion: 0.22
Nodes (6): LoginGuard, fails_, lockedUntil_, lockMs_, maxFails_, test_auth()

### Community 43 - "Icons and CI Workflow"
Cohesion: 0.22
Nodes (9): PWA App Icon SVG, GitHub Pages PWA Publish Workflow, PWA Icon 192x192 PNG, PWA Icon 512x512 PNG, PWA Maskable Icon 192x192 PNG, PWA Maskable Icon 512x512 PNG, UI App Icon SVG, Staged Auto-Reconnect (+1 more)

### Community 44 - "Web Serial Package"
Cohesion: 0.22
Nodes (8): description, exports, license, main, name, private, type, version

### Community 45 - "Bluetooth State"
Cohesion: 0.25
Nodes (8): BtState, Connected, Connecting, Error, Idle, Off, Scanning, btStateName()

### Community 46 - "Scan Devices"
Cohesion: 0.25
Nodes (5): ScanDevice, likelyElm, mac, name, rssi

### Community 47 - "Web Bridge Helpers"
Cohesion: 0.39
Nodes (7): bridgeText(), devicesJson(), lineJson(), loop(), sendEvent(), serviceBridge(), stateJson()

### Community 51 - "Trip Log Utilities"
Cohesion: 0.33
Nodes (5): SPEED_FIELD, EVENT_TEXT, SPEED_SHOWN_FIELD, SPEED_SPIKE_FIELD, TRIP_RATES

### Community 55 - "Mock ECU Actions"
Cohesion: 0.67
Nodes (6): connectSim(), doEcuTest(), doInit(), log(), sendRaw(), sleep()

### Community 56 - "Alert Phase Enum"
Cohesion: 0.40
Nodes (5): AlertPhase, Cooldown, Idle, Wait2101, WaitAtrv

## Ambiguous Edges - Review These
- `PWA App Icon SVG` → `PWA Icon 192x192 PNG`  [AMBIGUOUS]
  apps/pwa/public/icons/icon-any-192.png · relation: conceptually_related_to
- `PWA App Icon SVG` → `PWA Icon 512x512 PNG`  [AMBIGUOUS]
  apps/pwa/public/icons/icon-any-512.png · relation: conceptually_related_to
- `PWA App Icon SVG` → `PWA Maskable Icon 192x192 PNG`  [AMBIGUOUS]
  apps/pwa/public/icons/icon-maskable-192.png · relation: conceptually_related_to
- `PWA App Icon SVG` → `PWA Maskable Icon 512x512 PNG`  [AMBIGUOUS]
  apps/pwa/public/icons/icon-maskable-512.png · relation: conceptually_related_to

## Knowledge Gaps
- **131 isolated node(s):** `@obdii/core`, `@obdii/serial-node`, `@obdii/core`, `@obdii/ui`, `@obdii/web-serial` (+126 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 448 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **15 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `ESP32 ELM327 Firmware README` connect `Project Documentation` to `ESP32 Web API`, `ESP32 Bluetooth Task`, `ESP32 Web Build`?**
  _High betweenness centrality (0.279) - this node is a cross-community bridge._
- **Are the 4 inferred relationships involving `startApp()` (e.g. with `addLog()` and `loadPorts()`) actually correct?**
  _`startApp()` has 4 INFERRED edges - model-reasoned connections that need verification._
- **What connects `@obdii/core`, `@obdii/serial-node`, `@obdii/core` to the rest of the system?**
  _131 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Alerts UI` be split into smaller, more focused modules?**
  _Cohesion score 0.05192837465564738 - nodes in this community are weakly interconnected._
- **Why does `ElmLink` connect `ESP32 ELM Link` to `ELM Link Jobs`, `ELM Link Commands`, `ESP32 Settings`, `ESP32 Bluetooth Task`, `Scan Devices`, `ESP32 Main and Config`, `Alert Phase Enum`, `ELM Alert FSM`, `ELM Status Model`?**
  _High betweenness centrality (0.091) - this node is a cross-community bridge._

### Low-confidence Hints
_AMBIGUOUS edges — the extractor was unsure. Verify before acting on these._

- **What is the exact relationship between `PWA App Icon SVG` and `PWA Icon 192x192 PNG`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
- **What is the exact relationship between `PWA App Icon SVG` and `PWA Icon 512x512 PNG`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
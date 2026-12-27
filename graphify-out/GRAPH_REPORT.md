# Graph Report - OBDII_cli  (2026-12-24)

## Corpus Check
- 224 files · ~257,335 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 13 file(s) not represented in the graph (top: (none) 4, .webmanifest 3, .css 3)

## Summary
- 2634 nodes · 6833 edges · 118 communities (102 shown, 16 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 237 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Garage handlers & admin
- OBD session & transport
- Shop PWA UI
- Garage PWA UI
- Shop schemas & validation
- UI sync & outbox
- ESP32 mock & web build
- Main UI & i18n
- Alerts engine & UI
- Garage operations
- Server app & auth
- Fuel store & profile
- DB adapters & auth
- Garage manifest deps
- Shop data layer
- Route handlers (attachments)
- Fuel store types
- CLI diagnostics
- Server test suite
- ESP32 ELM link state
- Garage store core
- Garage endpoint build
- Fuel UI
- Root Manifest
- Simulated ECU transport
- Charts & sensor meta
- Units & profile export
- Trip UI & retention
- Index
- ESP32 ELM link core
- ELM327 protocol driver
- ESP32 web server
- ESP32 settings
- ECU profiles & OBD commands
- Packages Manifest
- Anomaly detection
- Server core
- Jobs & worker
- Data Diagnostics
- ESP32 events
- Shop sync & ids
- QR pairing
- Remote client
- Trip files & logging
- OBD text parser (C++)
- Calibration
- Profile import/export
- Fuel Model
- Packages Tests
- Main
- KWP decode library
- Trip Ui
- Display Config
- Auth core (C++)
- Apps Manifest
- Apps Manifest 55
- Apps Manifest 56
- ESP32 ELM link helpers
- Trip Store
- Apps Manifest 59
- Tests Tests
- Packages Tests 61
- Build
- K6 Load
- Monitor
- Packages Manifest 65
- Packages Manifest 66
- Log store
- Sampling
- Trip Ui 69
- Node serial transport
- Firmware Tests
- Elm Link
- Root Manifest 73
- Data Utils
- Trip Log
- Elm Link 76
- Packages Manifest 77
- Diagnostics logic
- Packages Manifest 79
- Root Manifest 80
- Apps Tests
- Auth Core
- Pairing
- Calibration Ui
- Packages Tests 85
- Backup
- Csv Chart
- Packages Manifest 88
- Elm Link 89
- Elm Link 90
- Readcache
- Packages Tests 92
- Time Format
- Data Notifications
- Data Catalogs
- Elm Link 97
- Recording policy
- Root Manifest 99
- Root Manifest 100
- Root Manifest 101
- Root Manifest 102
- Root Manifest 103
- Root Manifest 104
- Root Manifest 105
- Root Manifest 106
- Root Manifest 107
- Root Manifest 108
- Root Manifest 109
- Root Manifest 110
- Web
- Root Manifest 112
- Root Manifest 113
- Root Manifest 114
- Sw
- Sw 116

## God Nodes (most connected - your core abstractions)
1. `startFuelUI()` - 103 edges
2. `ElmLink` - 83 edges
3. `t()` - 81 edges
4. `startApp()` - 58 edges
5. `mapRow()` - 54 edges
6. `FuelStore` - 53 edges
7. `badRequest()` - 51 edges
8. `createApp()` - 40 edges
9. `store` - 40 edges
10. `store` - 40 edges

## Surprising Connections (you probably didn't know these)
- `selectPort()` --calls--> `listPorts()`  [EXTRACTED]
  apps/cli/src/index.js → packages/serial-node/src/index.js
- `connectToDevice()` --calls--> `NodeSerialTransport`  [EXTRACTED]
  apps/cli/src/index.js → packages/serial-node/src/index.js
- `main()` --calls--> `getProfile()`  [EXTRACTED]
  apps/cli/src/index.js → packages/core/src/ecu-profiles.js
- `makeTransport()` --calls--> `SimTransport`  [EXTRACTED]
  apps/server/src/server.js → packages/core/src/sim-transport.js
- `server` --calls--> `generateHTMLReport()`  [EXTRACTED]
  apps/server/src/server.js → packages/core/src/dtc-database.js

## Import Cycles
- None detected.

## Communities (118 total, 16 thin omitted)

### Community 0 - "Garage handlers & admin"
Cohesion: 0.08
Nodes (73): getOrgStats(), purgeBusinessData(), purgeRetention(), registerAdminHandlers(), ENTITY_LOADERS, KINDS, MIME_EXT, registerAttachmentHandlers() (+65 more)

### Community 1 - "OBD session & transport"
Cohesion: 0.05
Nodes (17): ObdSession, sleep(), DirectClient, Esp32Client, CLOSE_BUSY, CLOSE_NO_ADAPTER, CLOSE_TAKEN, closeText() (+9 more)

### Community 2 - "Shop PWA UI"
Cohesion: 0.09
Nodes (73): afterLogin(), alignCursors(), ANOMALY_STATUS_LABEL, api(), apiBlob(), ApiError, ATTACHMENT_KIND_LABEL, attachmentExt() (+65 more)

### Community 3 - "Garage PWA UI"
Cohesion: 0.09
Nodes (73): afterLogin(), alignCursors(), ANOMALY_STATUS_LABEL, api(), apiBlob(), ApiError, ATTACHMENT_KIND_LABEL, attachmentExt() (+65 more)

### Community 4 - "Shop schemas & validation"
Cohesion: 0.07
Nodes (57): pageParams(), fillDefaults(), registerSyncRoutes(), applyChange(), SYNC_ENTITIES, assertCan(), can(), canAccessVehicle() (+49 more)

### Community 5 - "UI sync & outbox"
Cohesion: 0.06
Nodes (43): ACTION, newOpId(), Outbox, OUTBOX_KEY, OUTBOX_LIMIT, text(), apiBase(), esc() (+35 more)

### Community 6 - "ESP32 mock & web build"
Cohesion: 0.06
Nodes (46): RFC-6455, appIndexHtml(), buildAssets(), bundleEsp32Js(), cBytes(), cString(), FW, gz() (+38 more)

### Community 7 - "Main UI & i18n"
Cohesion: 0.10
Nodes (46): esc(), fmt(), isSpeed(), setText(), startApp(), codeMatches(), dtcFilters(), filterDtcHistory() (+38 more)

### Community 8 - "Alerts engine & UI"
Cohesion: 0.08
Nodes (24): ALERT_DEFS, ALERT_IDS, AlertEngine, defaultAlertConfig(), fieldValue(), fmt(), mergeAlertConfig(), SEVERITIES (+16 more)

### Community 9 - "Garage operations"
Cohesion: 0.22
Nodes (47): hashCode(), schemaVersion(), conflict(), notFound(), assertReferences(), auditList(), authLogin(), authMe() (+39 more)

### Community 10 - "Server app & auth"
Cohesion: 0.11
Nodes (41): clone(), compile(), createApp(), createRouter(), ENV_SUFFIXES, pageParams(), publicUser(), slugFor() (+33 more)

### Community 11 - "Fuel store & profile"
Cohesion: 0.10
Nodes (4): byDateDesc(), FuelStore, seed(), seed()

### Community 12 - "DB adapters & auth"
Cohesion: 0.10
Nodes (26): migrate(), nowIso(), createPostgresAdapter(), makeRunner(), normalizeSql(), createSqliteAdapter(), openSqliteDatabase(), clone() (+18 more)

### Community 13 - "Garage manifest deps"
Cohesion: 0.05
Nodes (42): roles, strategy, origins, migrations, provider, dependencies, nodemailer, @obd2/garage-core (+34 more)

### Community 15 - "Route handlers (attachments)"
Cohesion: 0.13
Nodes (36): assertEntityVehicle(), decodeBase64(), ENTITY_LOADERS, filenameFor(), KINDS, MIME_EXT, normalizeEntity(), normalizeKind() (+28 more)

### Community 16 - "Fuel store types"
Cohesion: 0.11
Nodes (31): clone(), DEFAULT_FUEL_TYPES, DEFAULT_MAINTENANCE_TYPES, emptyFuelState(), EXPENSE_CATEGORIES, FUEL_BACKUP_KEY, FUEL_KEY, LEGACY_FUEL_CODES (+23 more)

### Community 17 - "CLI diagnostics"
Cohesion: 0.18
Nodes (35): ask(), bar(), BAR_SCALE, buildLiveSampler(), C, clearDTCs(), clearScreen(), connectToDevice() (+27 more)

### Community 18 - "Server test suite"
Cohesion: 0.10
Nodes (14): setup(), vehicleBody(), pair(), setupVehicle(), vehicleBody(), addCustomerUser(), addMember(), createShop() (+6 more)

### Community 19 - "ESP32 ELM link state"
Cohesion: 0.05
Nodes (32): ElmLink, alertCooldownUntilMs_, alertKwpInitTried_, alertNextMs_, alertPhase_, alertsEnabled_, beepDurMs_, beepNextMs_ (+24 more)

### Community 21 - "Garage endpoint build"
Cohesion: 0.07
Nodes (28): appDir, appVars, buildEndpoint(), bundleOperation(), config, configPath, cryptoShimPlugin, distDir (+20 more)

### Community 22 - "Fuel UI"
Cohesion: 0.14
Nodes (36): localDateTime(), esc(), fmtNum(), startFuelUI(), autoFuel(), checkMaintenanceAlerts(), computeMetrics(), drawHistory() (+28 more)

### Community 23 - "Root Manifest"
Cohesion: 0.05
Nodes (36): author, description, engines, node, license, name, private, scripts (+28 more)

### Community 24 - "Simulated ECU transport"
Cohesion: 0.08
Nodes (12): getProfile(), CAPTURE_18, CAPTURE_2101, CAPTURE_2101_ENGINE_OFF, hexToBytes(), kwpFrame(), SimTransport, toHex() (+4 more)

### Community 25 - "Charts & sensor meta"
Cohesion: 0.15
Nodes (33): CSS_COLOR, esc(), FALLBACK, fmt(), startCharts(), cardText(), chartFor(), clearView() (+25 more)

### Community 26 - "Units & profile export"
Cohesion: 0.12
Nodes (29): dtcTable(), esc(), num(), renderHtml(), table(), CONSUMPTION_UNITS, consumptionLabelKey(), consumptionToKmPerUsGallon() (+21 more)

### Community 27 - "Trip UI & retention"
Cohesion: 0.14
Nodes (23): clampInt(), DAY_MS, extendRetention(), loadRetention(), normalizeRetention(), oldestTime(), partitionByAge(), RETENTION_DEFAULTS (+15 more)

### Community 28 - "Index"
Cohesion: 0.11
Nodes (22): dist, MIME, port, openDatabase(), app, config, db, jobs (+14 more)

### Community 31 - "ESP32 web server"
Cohesion: 0.18
Nodes (19): authed(), begin(), bridgeText(), devicesJson(), guarded(), lineJson(), loop(), param() (+11 more)

### Community 32 - "ESP32 settings"
Cohesion: 0.11
Nodes (19): checkPassword(), load(), randomHex(), save(), setPassword(), Settings, alertsEnabled, apPass (+11 more)

### Community 33 - "ECU profiles & OBD commands"
Cohesion: 0.11
Nodes (15): dtcDatabase, ECU_ID_NAMES, ECU_ID_SUBFUNCTIONS, ECU_PROFILES, ENGINE_STATE_BITS, KWP_DATA_BLOCKS, consoleLogger, D (+7 more)

### Community 34 - "Packages Manifest"
Cohesion: 0.07
Nodes (27): dependencies, @obd2/shop-core, description, engines, node, exports, ./access, ./auth (+19 more)

### Community 35 - "Anomaly detection"
Cohesion: 0.12
Nodes (8): ANOMALY_DEFAULT_MESSAGES, AnomalyBuffer, AnomalyMonitor, newAnomalyId(), normalizeSample(), valueOf(), monitor(), T

### Community 36 - "Server core"
Cohesion: 0.10
Nodes (26): args, broadcast(), checkPin(), CLEAR_PIN, clearDtcs(), CORE_DIR, DEFAULT_LOGS_DIR, __dirname (+18 more)

### Community 37 - "Jobs & worker"
Cohesion: 0.10
Nodes (18): loadConfig(), resolveJwtKey(), buildEmail(), getSmtpConfig(), runMaintenanceReminders(), runNotificationDispatch(), sendEmail(), startJobs() (+10 more)

### Community 38 - "Data Diagnostics"
Cohesion: 0.20
Nodes (17): filtersFor(), inClause(), withAttachments(), createStore(), DTC_BOOLEANS, filtersFor(), inClause(), withDiagnostics() (+9 more)

### Community 39 - "ESP32 events"
Cohesion: 0.12
Nodes (10): EventBus, lastId_, mtx_, scanDirty_, stateDirty_, LogLine, id, level (+2 more)

### Community 40 - "Shop sync & ids"
Cohesion: 0.13
Nodes (16): RFC-4122, uniqueSlug(), hex(), isUuid(), uuidv7(), uuidv7Time(), BATCH_SIZE_DEFAULT, createSyncEngine() (+8 more)

### Community 41 - "QR pairing"
Cohesion: 0.14
Nodes (22): ALIGN_CENTERS, capacityBytes(), DATA_CODEWORDS, drawAlignment(), drawData(), drawFinder(), drawFormat(), drawFunctionPatterns() (+14 more)

### Community 43 - "Trip files & logging"
Cohesion: 0.13
Nodes (11): makeServerRecorder(), TRIP_ID_RE, TripFiles, SPEED_FIELD, EVENT_TEXT, parseTripJsonl(), SPEED_SHOWN_FIELD, SPEED_SPIKE_FIELD (+3 more)

### Community 44 - "OBD text parser (C++)"
Cohesion: 0.23
Nodes (18): checkCommand(), cleanResponse(), decodeKwpFrames(), extractVersion(), hexBytes(), isElmError(), isHexChar(), isInfoLine() (+10 more)

### Community 45 - "Calibration"
Cohesion: 0.17
Nodes (11): haversineM(), linearFit(), median(), pearson(), robustFit(), SPEED_BYTE, SPEED_FIELD, SpeedCalibrator (+3 more)

### Community 46 - "Profile import/export"
Cohesion: 0.15
Nodes (16): buildBackup(), buildVehicleReport(), safeName(), BACKUP_EXPORT_TYPE, detectImportKind(), emptySummary(), hasValue(), importDocument() (+8 more)

### Community 47 - "Fuel Model"
Cohesion: 0.28
Nodes (18): addMonthsTimestamp(), clamp(), deriveFuelFields(), entryTimestamp(), FUEL_TYPES, fuelMetrics(), fuelSegments(), isFullTank() (+10 more)

### Community 48 - "Packages Tests"
Cohesion: 0.14
Nodes (5): El, LIVE_FIELDS, ORDER, setup(), TRIP_CSV

### Community 49 - "Main"
Cohesion: 0.15
Nodes (4): checkFactoryReset(), loop(), setup(), startAccessPoint()

### Community 50 - "KWP decode library"
Cohesion: 0.15
Nodes (12): decode2101(), EngineData, coolantTemp, engineState, rpm, throttle, valid, voltage (+4 more)

### Community 52 - "Display Config"
Cohesion: 0.18
Nodes (17): defaultDisplayConfig(), DISPLAY_KEY, FIELDS, loadDisplayConfig(), NAME_TO_GROUP, NAME_TO_ID, numberOr(), resetDisplayConfig() (+9 more)

### Community 53 - "Auth core (C++)"
Cohesion: 0.21
Nodes (8): cookieValue(), digestEq(), SessionTable, s_, ttl_, Slot, lastSeen, token

### Community 54 - "Apps Manifest"
Cohesion: 0.12
Nodes (16): bin, obdii-cli, dependencies, @obdii/core, @obdii/serial-node, description, @obdii/core, @obdii/serial-node (+8 more)

### Community 55 - "Apps Manifest 55"
Cohesion: 0.12
Nodes (16): dependencies, @obdii/core, @obdii/ui, @obdii/web-serial, description, @obdii/core, @obdii/ui, @obdii/web-serial (+8 more)

### Community 56 - "Apps Manifest 56"
Cohesion: 0.12
Nodes (16): dependencies, @obdii/core, @obdii/serial-node, @obdii/ui, description, @obdii/core, @obdii/serial-node, @obdii/ui (+8 more)

### Community 57 - "ESP32 ELM link helpers"
Cohesion: 0.12
Nodes (17): ElmStatus, alert, alertsEnabled, autoReconnect, bt, busy, buzzerEnabled, ecu (+9 more)

### Community 58 - "Trip Store"
Cohesion: 0.34
Nodes (3): IdbTripStore, req2p(), tx2p()

### Community 59 - "Apps Manifest 59"
Cohesion: 0.12
Nodes (15): dependencies, @obd2/shop-core, description, engines, node, @obd2/shop-core, license, main (+7 more)

### Community 60 - "Tests Tests"
Cohesion: 0.17
Nodes (8): SpeedSpikeFilter, run(), authTokens, createFuelEntries(), createVehicles(), metrics, request(), setupTestOrgs()

### Community 61 - "Packages Tests 61"
Cohesion: 0.16
Nodes (9): BEEPS, PHRASES, VOICES, api(), form(), makeClient(), MOCK, outRoot (+1 more)

### Community 62 - "Build"
Cohesion: 0.13
Nodes (13): assets, demo, dist, files, hash, here, importMap, jsonLd (+5 more)

### Community 63 - "K6 Load"
Cohesion: 0.13
Nodes (9): headers(), fuelEntryDuration, isolationChecks, listVehiclesDuration, loginErrors, options, orgTokens, orgVehicles (+1 more)

### Community 64 - "Monitor"
Cohesion: 0.38
Nodes (13): check_alerts(), check_auth(), check_db(), check_disk_space(), check_health(), check_memory(), check_notification_queue(), http_get() (+5 more)

### Community 65 - "Packages Manifest 65"
Cohesion: 0.14
Nodes (13): description, engines, node, exports, license, main, name, private (+5 more)

### Community 66 - "Packages Manifest 66"
Cohesion: 0.14
Nodes (13): dependencies, @obdii/core, @obdii/web-serial, description, @obdii/core, @obdii/web-serial, license, name (+5 more)

### Community 67 - "Log store"
Cohesion: 0.30
Nodes (10): addLog(), flushLog(), appendLog(), clearLog(), LEVELS, loadLog(), newLogId(), normalizeEntry() (+2 more)

### Community 68 - "Sampling"
Cohesion: 0.22
Nodes (5): aggregateRecords(), MINUTE_MS, MinuteAggregator, r3(), T

### Community 70 - "Node serial transport"
Cohesion: 0.15
Nodes (5): makeTransport(), describePort(), listPorts(), NodeSerialTransport, serialport

### Community 71 - "Firmware Tests"
Cohesion: 0.15
Nodes (5): CommandCheck, ok, reason, test_allowlist(), test_normalize()

### Community 72 - "Elm Link"
Cohesion: 0.15
Nodes (13): Job, arg, arg2, arg3, type, JobType, J_CMD, J_CONNECT (+5 more)

### Community 73 - "Root Manifest 73"
Cohesion: 0.17
Nodes (11): addons, buildpacks, description, image, keywords, logo, name, repository (+3 more)

### Community 74 - "Data Utils"
Cohesion: 0.30
Nodes (9): inClause(), withBook(), addMonths(), buildAssignments(), plain(), toCamel(), toSnake(), createStore() (+1 more)

### Community 77 - "Packages Manifest 77"
Cohesion: 0.18
Nodes (10): description, exports, license, main, name, private, scripts, test (+2 more)

### Community 79 - "Packages Manifest 79"
Cohesion: 0.18
Nodes (10): dependencies, serialport, description, exports, license, main, name, private (+2 more)

### Community 80 - "Root Manifest 80"
Cohesion: 0.20
Nodes (10): env, SMTP_FROM, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, description, required, description, required (+2 more)

### Community 81 - "Apps Tests"
Cohesion: 0.22
Nodes (6): createVehicle(), PNG_BASE64, PNG_BYTES, PNG_SHA, vehicleBody(), BASE

### Community 82 - "Auth Core"
Cohesion: 0.22
Nodes (6): LoginGuard, fails_, lockedUntil_, lockMs_, maxFails_, test_auth()

### Community 83 - "Pairing"
Cohesion: 0.33
Nodes (8): createPairingCode(), LINK_PERMISSIONS, normalizePairingCode(), normalizePermissions(), PAIRING_ALPHABET, PAIRING_CODE_LENGTH, PAIRING_MAX_ATTEMPTS, PAIRING_TTL_MS

### Community 84 - "Calibration Ui"
Cohesion: 0.42
Nodes (9): closeDialog(), fmt(), openDialog(), setText(), startCalibration(), render(), renderSummary(), stop() (+1 more)

### Community 86 - "Backup"
Cohesion: 0.53
Nodes (9): backup_postgres(), backup_sqlite(), cleanup_old(), compress_and_encrypt(), error(), log(), main(), backup.sh script (+1 more)

### Community 87 - "Csv Chart"
Cohesion: 0.36
Nodes (7): tripToCSV(), KNOWN, parseTripCsv(), sensorColumn(), splitCsvLine(), TIME_COLS, GPS_MIN_KMH

### Community 88 - "Packages Manifest 88"
Cohesion: 0.22
Nodes (8): description, exports, license, main, name, private, type, version

### Community 89 - "Elm Link 89"
Cohesion: 0.25
Nodes (8): BtState, Connected, Connecting, Error, Idle, Off, Scanning, btStateName()

### Community 90 - "Elm Link 90"
Cohesion: 0.25
Nodes (5): ScanDevice, likelyElm, mac, name, rssi

### Community 91 - "Readcache"
Cohesion: 0.36
Nodes (4): createReadCache(), idbCacheAdapter(), memoryCacheAdapter(), READ_ENTITIES

### Community 92 - "Packages Tests 92"
Cohesion: 0.25
Nodes (3): client, MemoryStorage, trips

### Community 93 - "Time Format"
Cohesion: 0.57
Nodes (5): clock(), day(), pad(), toDate(), at

### Community 94 - "Data Notifications"
Cohesion: 0.47
Nodes (4): BACKOFF_MINUTES, filtersFor(), nextBackoff(), withNotifications()

### Community 96 - "Data Catalogs"
Cohesion: 0.60
Nodes (4): mapCatalog(), tableFor(), TABLES, withCatalogs()

### Community 97 - "Elm Link 97"
Cohesion: 0.40
Nodes (5): AlertPhase, Cooldown, Idle, Wait2101, WaitAtrv

### Community 98 - "Recording policy"
Cohesion: 0.80
Nodes (3): DEFAULT_BLOCK_LIMITS, rotationReason(), shouldRotate()

### Community 99 - "Root Manifest 99"
Cohesion: 0.50
Nodes (4): description, required, value, ALLOW_REGISTRATION

### Community 100 - "Root Manifest 100"
Cohesion: 0.50
Nodes (4): description, required, value, APP_BASE_URL

### Community 101 - "Root Manifest 101"
Cohesion: 0.50
Nodes (4): description, required, value, CORS_ORIGINS

### Community 102 - "Root Manifest 102"
Cohesion: 0.50
Nodes (4): JWT_KEY, description, generator, required

### Community 103 - "Root Manifest 103"
Cohesion: 0.50
Nodes (4): LOGIN_ATTEMPTS_PER_MINUTE, description, required, value

### Community 104 - "Root Manifest 104"
Cohesion: 0.50
Nodes (4): MAX_BODY_BYTES, description, required, value

### Community 105 - "Root Manifest 105"
Cohesion: 0.50
Nodes (4): NODE_ENV, description, required, value

### Community 106 - "Root Manifest 106"
Cohesion: 0.50
Nodes (4): PAIRING_ATTEMPTS_PER_MINUTE, description, required, value

### Community 107 - "Root Manifest 107"
Cohesion: 0.50
Nodes (4): PURGE_BATCH_SIZE, description, required, value

### Community 108 - "Root Manifest 108"
Cohesion: 0.50
Nodes (4): SMTP_PORT, description, required, value

### Community 109 - "Root Manifest 109"
Cohesion: 0.50
Nodes (4): SMTP_SECURE, description, required, value

### Community 110 - "Root Manifest 110"
Cohesion: 0.50
Nodes (4): formation, web, quantity, size

### Community 112 - "Root Manifest 112"
Cohesion: 0.67
Nodes (3): SMTP_HOST, description, required

### Community 113 - "Root Manifest 113"
Cohesion: 0.67
Nodes (3): SMTP_PASS, description, required

### Community 114 - "Root Manifest 114"
Cohesion: 0.67
Nodes (3): SMTP_USER, description, required

## Knowledge Gaps
- **121 isolated node(s):** `@obdii/core`, `@obdii/serial-node`, `@obd2/garage-core`, `@obd2/shop-core`, `@obdii/core` (+116 more)
  These have ≤1 connection - possible missing edges. (Counts symbols only; 841 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **16 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `t()` connect `Main UI & i18n` to `UI sync & outbox`, `Alerts engine & UI`, `Calibration`, `Profile import/export`, `Fuel Model`, `Trip Ui`, `Calibration Ui`, `Display Config`, `Fuel UI`, `Charts & sensor meta`, `Units & profile export`, `Trip UI & retention`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Are the 28 inferred relationships involving `startFuelUI()` (e.g. with `.deleteExpense()` and `.deleteFuel()`) actually correct?**
  _`startFuelUI()` has 28 INFERRED edges - model-reasoned connections that need verification._
- **What connects `@obdii/core`, `@obdii/serial-node`, `@obd2/garage-core` to the rest of the system?**
  _121 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Garage handlers & admin` be split into smaller, more focused modules?**
  _Cohesion score 0.08475247524752476 - nodes in this community are weakly interconnected._
- **Why does `ELM327` connect `ELM327 protocol driver` to `OBD session & transport`, `ECU profiles & OBD commands`, `ESP32 mock & web build`, `CLI diagnostics`, `Simulated ECU transport`?**
  _High betweenness centrality (0.027) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `startApp()` (e.g. with `loadPorts()` and `renderEcu()`) actually correct?**
  _`startApp()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **Should `OBD session & transport` be split into smaller, more focused modules?**
  _Cohesion score 0.05280437756497948 - nodes in this community are weakly interconnected._
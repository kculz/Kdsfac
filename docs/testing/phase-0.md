# Phase 0 validation

Unit tests exercise contract rejection, money safety, optimistic concurrency and kitchen transitions. Integration tests use real PostgreSQL and HTTP adapters: migration repeatability, seed, login, scoped enrollment, authoritative pricing, 12 simultaneous duplicate creates, 10 competing bumps, transactional fault rollback, response-loss replay, outbox publication failure, two live authenticated Socket.IO displays, disconnected-display cursor recovery, durable rejected receipts, authority rejection, tenant constraints, role restrictions, outlet creation and refresh rotation.

Use a disposable database whose name ends in `_test`. The suite loads the original schema as an upgrade fixture, preserves existing records, applies the migration manifest and seeds test identities. A separate generated schema verifies a fresh install and is removed after that test. Use a fresh database for each run; it deliberately does not wipe existing data.

These tests do not certify physical devices, eight-hour offline storage, stock concurrency, Redis fan-out, edge replication, production throughput, transport on two physical displays, container builds or backup restores. They establish the API/database foundation. CI runs the suite in a fresh PostgreSQL container.

## Recorded local verification — 2026-11-06

Node 24.22.2, pnpm 10.28.2, PostgreSQL 18.4. Thirty unit/contract/queue/client tests, thirty-six database/HTTP/realtime/configuration integration tests and thirteen Chrome end-to-end checks pass. Format, lint/boundary guard, typecheck and build pass. The production dependency audit reports no known vulnerabilities. The migration CLI, seed CLI, API process startup and live/readiness endpoints were exercised against a separate disposable database. Docker is unavailable in the local environment; container startup remains unverified. Headless Chrome on the local machine exercised the console, and manager, cook and mobile cashier screenshots were visually inspected. Physical-device/offline certification remains pending.

## Kitchen MVP increment

The transition matrix covers every permitted and rejected start/bump/recall path. PostgreSQL integration tests cover start-to-ready-to-recall rework, first-start timestamp preservation, payment/price independence, multi-line readiness, terminal-order transaction rollback, stale competing starts, per-action permissions, cross-outlet item IDs, assignment replacement and validation, versioned management races, durable command replay, requests authenticated before scope changes, revoked-credential rejection and live socket disconnection.

Upgrade tests retain a device and an order from schema 001 and verify default versions, additive migration records, readiness rejection before migration and conservative permission grants before reseeding. A fresh-schema test separately applies both migrations and verifies repeatability and seed viability.

## P1-A online operations gate

The shared API client is tested for browser-native fetch binding, role-aware endpoint selection, enrollment prompts, concurrent refresh coalescing, stable command identity/epoch during authentication retry, authority conflict handling, local logout cleanup, remote 204 logout, and delayed responses from older sessions. A native Window.fetch binding bug exposed by Chrome is covered by a regression test.

The real API suite verifies scoped context for managers and enrolled cooks, ignored forged scope query parameters, writer changes without promotion, no-store API responses, and an actual expired session refreshed and revoked through the shared client.

`pnpm test:e2e` starts isolated servers and a temporary schema, then runs seven checks in installed headless Google Chrome: manager create/start/bump/recall, automatic expiry recovery, changed-authority read-only controls, logout cleanup, enrollment prompt for an unregistered cook, assigned cooking actions without cashier/admin views, and a cashier view at a 390px mobile viewport without horizontal overflow. No page runtime errors were recorded. Screenshots are written under ignored `artifacts/e2e/`; CI uploads these as workflow artifacts.

The runner requires `TEST_DATABASE_URL` ending in `_test` and Google Chrome (or `BROWSER_EXECUTABLE`). It does not connect to the development `.env` database. See [development phases](../DEVELOPMENT_PHASES.md) for the remaining acceptance gates.

## P1-B outlet operations gate

Migration 003 is included in both the fresh-install and original-schema upgrade tests. Configuration tests verify optimistic station/menu updates, archive behavior, unchanged purchased prices/routes, draft repricing and immutable submitted lines, idempotent queued cancellation, rejection after preparation, bounded staff grants, password secrecy, one-use concurrent pairing claims, hashed code/credential storage, expiry, foreign-station denial and assigned-outlet session rotation. Staff email is omitted from durable business-event payloads because the broad order feed is not a staff-directory permission.

The client fault suite verifies that pairing retries retain the same generated credential and command key, and outlet switching drops previous device scope. The browser gate now has thirteen checks, adding fresh-outlet UI setup across two stations, staff creation and code approval, a multi-item $14.50 draft amendment with notes, queued cancellation, a newly created cook pairing to only the Fryer station, immutable kitchen snapshots after catalog archival, and UI device revocation. It also reopens saved drafts through the real DTO to prove subsequent amendments send only permitted request fields.

Browser assertions caught and resolved duplicate sibling React keys and missing accessible select names, a stale station list in the pairing form, success-message/view timing, and a missing favicon. The gate checks browser runtime/console errors and 390px layout. Configuration screenshots are taken before displaying the pairing code; the final operations screenshot excludes credential controls.

## P1-C storage increment

Run `pnpm test:storage` with Chrome installed (or set `BROWSER_EXECUTABLE`). It uses an isolated browser profile and intercepted test origin without a database or API server. The acceptance case covers IndexedDB close/reopen persistence, immutable operation IDs, transaction rollback across operations and cursor, cursor monotonicity, change-scope rejection and actor isolation. No credentials are persisted. The current case also verifies version-1 journal upgrade to schema version 2, atomic sequence rollback, persisted snapshots/conflicts, receipt rollback and explicit cursor reset. Full console integration is covered by the completion gate below.

## P1-C protocol increment — 2026-11-08

The versioned protocol adds eight real PostgreSQL/HTTP cases: concurrent push replay and REST receipt interoperability, durable version conflicts, permissions/device/outlet/authority rejection, live permission changes before replay, protocol/envelope validation, scoped snapshot and pull recovery, consistent snapshots behind a concurrent write, and reassignment/revocation. The authenticated transport adds three unit cases for refresh-preserved envelopes, receipt identity and protocol validation. The integration runner selects only `tests/integration/`; Chrome storage acceptance remains a separate command.

This initial protocol increment preceded console wiring. The completion gate below supersedes that browser scope; native-client behavior remains unverified.

Local protocol verification used Node 25.6.1, pnpm 10.28.2 and an isolated PostgreSQL 18.4 cluster. The project still pins Node 24.22.2 for CI. Thirty-three unit tests and all eight final sync API cases passed; the full database suite passed before the additional permission-replay case was added (43 cases at that point). Formatting, dependency boundaries, lint, typecheck and build passed. Concurrent build/browser validation caused setup and initial-navigation timeouts; the sync suite passed on its own without changing its deadlines.

The console browser rerun passed initial navigation, the existing manager/session checks and fresh-outlet/staff/pairing setup, then timed out waiting for the cashier “Order cancelled” confirmation. At the initial protocol checkpoint, the full browser gate was unresolved; passing API cancellation regressions do not substitute for it. The runner now allows 60 seconds for initial cold Vite navigation while retaining the existing 10-second workflow assertions.

## P1-C completion — 2026-11-08

Final validation passes: 40 unit/contract/client tests, 44 real PostgreSQL/HTTP/realtime tests, one headless Chrome storage acceptance case and all 17 combined console/browser checks. Formatting, lint/dependency boundaries, typecheck and production build pass. Local runtime was Node 25.6.1, pnpm 10.28.2 and isolated PostgreSQL 18.4; CI continues to use the pinned Node 24.22.2. The database suites ran only against disposable databases ending in `_test`.

The four new browser checks use a temporary persistent Chrome profile. They close and relaunch the browser with a queued offline draft, reauthenticate to the same display, verify the identical operation and one server order, lose a response after a committed kitchen action and verify one mutation, preserve conflicts through reload and cursor-ahead recovery, retry unchanged commands, remove a known conflict without undoing server state, and revoke a display while it has queued work. Reauthentication as an unenrolled cook restores no cached owner permissions. Conflict views also pass the 390px overflow check. Screenshots include `durable-conflict.png` and `durable-mobile.png` under ignored `artifacts/e2e/`.

The previously failing cancellation flow is verified in the combined gate. Cashier command confirmation is independent of view refresh, with assertions waiting separately for the refreshed list/board. The current-outlet selector preserves its authenticated option while the assigned-outlet list loads, preventing an empty selection during outlet setup. Online and durable browser suites start independent API instances so their unrelated login flows do not exhaust a shared rate-limit budget; both retain the production limiter unchanged.

The journal persists commands before sending, derives provisional views from an atomic journal/snapshot/receipt read and acknowledges success only with a committed authoritative snapshot. Controller fault tests cover session fencing, immutable retries, failed snapshot fetches, conflict retention, explicit resolution, cursor reset and live-context visibility. Storage tests cover additive schema upgrade and rollback across operations, sequence allocation, receipts and snapshot metadata.

P1-C browser synchronization is accepted within ADR 020's scope. Fresh authentication still requires connectivity after restart. Clearing/evicting site data removes the browser journal. Fully offline startup, installed Electron/Expo clients, SQLite/secure native credentials, physical displays and an eight-hour outage exercise remain P1-D/pilot gates.

## P1-D desktop increment — 2026-11-08

A real Electron 45.2.3 process with embedded Node 24.22.2 passed three native runtime scenarios: bundled local screen/isolated IPC/escaped notes/authenticated preparation; API-unavailable native restart with identical retained SQLite work; and same-device replay once, recall and logout cleanup. The test uses temporary application data and an isolated PostgreSQL schema. The native screenshot `artifacts/desktop/kitchen.png` was visually inspected. No real OS key-store prompt was approved by the test.

The workspace now passes 46 unit tests, 44 PostgreSQL/API regressions, typecheck (including desktop), build, lint/boundary checks and formatting. New unit coverage verifies native disk reopen, immutable operations, rollback across snapshot/receipt/ack/sequence, scope rejection, cursor reset and transaction serialization, provider-ciphertext-only credential persistence, failed protection, API-origin restrictions, typed IPC and preflight protection checks before pairing. The general workspace checks ran with host Node 25.6.1; the actual Electron runtime used the project's Node 24.22.2 version.

`pnpm test:desktop` is the repeatable local runtime gate and requires an installed Electron binary, a graphical desktop and a disposable `_test` database. Regular CI build/typecheck/unit checks include the desktop sources and native adapter; native OS runtime certification is not implied by the Linux foundation job. An inherited `ELECTRON_RUN_AS_NODE` environment flag is cleared by the app launcher; tests also isolate it from the Electron launch environment. Startup schedules window creation after readiness without suspending the main module's evaluation.

Still unverified: real OS key-store approval/identity across signed upgrades, signed installers/notarization, Windows/Linux runtime certification, Expo/Android client, bounded offline staff-session restoration, two physical displays and the eight-hour outage/recovery exercise. One Android V2_PRO was detected through ADB; this increment did not install software on that device. Xcode command-line tools are available, not a full Xcode installation. P1-D remains active.

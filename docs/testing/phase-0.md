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

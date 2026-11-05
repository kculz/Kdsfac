# Phase 0 validation

Unit tests exercise contract rejection, money safety, optimistic concurrency and kitchen transitions. Integration tests use real PostgreSQL and HTTP adapters: migration repeatability, seed, login, scoped enrollment, authoritative pricing, 12 simultaneous duplicate creates, 10 competing bumps, transactional fault rollback, response-loss replay, outbox publication failure, two live authenticated Socket.IO displays, disconnected-display cursor recovery, durable rejected receipts, authority rejection, tenant constraints, role restrictions, outlet creation and refresh rotation.

Use a disposable database whose name ends in `_test`. The suite loads the original schema as an upgrade fixture, preserves existing records, applies the migration manifest and seeds test identities. A separate generated schema verifies a fresh install and is removed after that test. Use a fresh database for each run; it deliberately does not wipe existing data.

These tests do not certify physical devices, eight-hour offline storage, stock concurrency, Redis fan-out, edge replication, production throughput, transport on two physical displays, container builds or backup restores. They establish the API/database foundation. CI runs the suite in a fresh PostgreSQL container.

## Recorded local verification — 2026-11-06

Node 24.22.2, pnpm 10.28.2, PostgreSQL 18.4. Seventeen unit/contract/queue tests and twenty-five database/HTTP/realtime integration tests pass. Format, lint/boundary guard, typecheck and build pass. The production dependency audit reports no known vulnerabilities. The migration CLI, seed CLI, API process startup and live/readiness endpoints were exercised against a separate disposable database. Docker is unavailable in the local environment; container startup and visual browser QA are not verified here.

## Kitchen MVP increment

The transition matrix covers every permitted and rejected start/bump/recall path. PostgreSQL integration tests cover start-to-ready-to-recall rework, first-start timestamp preservation, payment/price independence, multi-line readiness, terminal-order transaction rollback, stale competing starts, per-action permissions, cross-outlet item IDs, assignment replacement and validation, versioned management races, durable command replay, requests authenticated before scope changes, revoked-credential rejection and live socket disconnection.

Upgrade tests retain a device and an order from schema 001 and verify default versions, additive migration records, readiness rejection before migration and conservative permission grants before reseeding. A fresh-schema test separately applies both migrations and verifies repeatability and seed viability.

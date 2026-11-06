# KDSFAC

Standalone kitchen operations foundation based on [the development blueprint](KDSFAC_DEVELOPMENT_FOUNDATION.md). Phase 0 delivers a runnable API/database vertical slice and an online React development console. It has no external POS runtime or database dependency.

## Local setup

Use Node **24.22.2**, pnpm **10.28.2**, and Docker Compose. Native PostgreSQL 18 also works.

```sh
nvm use
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
pnpm infra:up
pnpm db:migrate
pnpm db:seed
pnpm dev:api
# In another terminal:
pnpm dev:web
```

Set `SEED_PASSWORD` in `.env` before seeding. The seed uses `owner@kdsfac.local`, tenant `10000000-0000-4000-8000-000000000001`, outlet `10000000-0000-4000-8000-000000000002`. Log into http://localhost:5173 with that password. Create and submit a menu item, open a second browser window, then start preparation, bump the ticket and recall it for rework. Managers can also select a registered display, change its allowed stations or revoke its credential with a reason. The console polls authoritative ticket views every three seconds. It is an online development tool, not an offline installed KDS. Tokens remain in memory and expire after 15 minutes; log in again when needed.

The API listens at http://localhost:4000. `/health/live` checks process health; `/health/ready` checks database access and every required migration. PostgreSQL and Redis are bound to loopback. Redis is reserved for future multi-process fan-out.

For the optional API container, migrate using the host command first, then run `docker compose -f infrastructure/docker/compose.yaml --profile api up --build -d`. Host-run API and container API use the same port; run one at a time.

## API slice

See [OpenAPI](docs/openapi/v1.json). Login returns opaque access/refresh tokens. All business mutations require a UUID `Idempotency-Key`, a bearer token and `X-Authority-Epoch: 1`. Scope comes from the authenticated session, never a request-body tenant/outlet claim.

1. `POST /api/v1/auth/login` with `{tenantId,outletId,email,password}`.
2. `GET /api/v1/menu/items` to discover current menu IDs.
3. `POST /api/v1/orders` with `{id,type:"takeaway",paymentPolicy:"pay_at_counter",items:[{id,menuItemId,quantity:1,notes:""}]}`.
4. `POST /api/v1/orders/:id/submit` with `{expectedVersion:1}`.
5. `GET /api/v1/kitchen/tickets`, then `POST /api/v1/kitchen/items/:itemId/start`, `/bump` or `/recall` with the current item `expectedVersion`. Recall accepts bumped items and returns the order to preparation.
6. `GET /api/v1/sync/pull?cursor=0`; persist the returned cursor and pull from it to recover missed changes. Socket.IO emits `changes.available` hints after commits.

Retry timed-out commands with the **same key and payload**. A different payload or actor with that key is a conflict. Prices are server-calculated snapshots. Bumps never change payment status. Cursors are decimal strings to preserve bigint precision. There is no event pruning in P0.

Managers can create an outlet and enroll station devices. Generate a device credential with `crypto.randomBytes(32).toString('base64url')` on the client, send `{name,credential,stationIds}` to `/devices/enroll`, then provide `X-Device-Token` alongside a valid user access token. Never log the credential. The seed includes one Grill station and menu item.

## Upgrade the existing foundation

Run `pnpm db:migrate` before restarting the API. Migration `002-kitchen-device-controls` adds device versions and item preparation/recall timestamps without rewriting existing records. Startup and readiness check the complete migration list. The migration grants `kitchen.start` to existing roles with `kitchen.bump`; `kitchen.recall` is granted automatically only to roles that already have both `kitchen.bump` and `devices.manage`. New development seeds include both permissions for the demo owner.

`GET /api/v1/devices` now returns device `version`, `stationIds` and `revokedAt`. Managers can use `GET /api/v1/stations`, `PATCH /api/v1/devices/:id/assignments` with `{expectedVersion,stationIds}`, and `POST /api/v1/devices/:id/revoke` with `{expectedVersion,reason}`. These commands need the same idempotency and authority headers as order commands. A revoked device cannot authenticate again; assignment changes and revocation also cause its live sockets to disconnect when the outbox publishes. A valid reassigned display must explicitly reconnect and refetch its station views.

## Quality checks

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
# Create a fresh disposable PostgreSQL DB, for example kdsfac_test:
TEST_DATABASE_URL=postgres://kdsfac:kdsfac@localhost:5432/kdsfac_test pnpm test:integration
```

Integration tests require a fresh database ending in `_test`; do not point them at business data. See [validation scope](docs/testing/phase-0.md), [module boundaries](docs/architecture/boundaries.md), [security gates](docs/security/baseline.md) and [restore procedure](docs/operations/restore.md).

## Scope and next steps

Implemented: strict workspace tooling, shared Zod contracts, fourteen ADRs, SQL migration through Sequelize, reproducible seed, scoped permissions, hashed rotating sessions, authority fencing, outlet creation, manager device enrollment, server-priced order snapshots, station tickets, versioned start/bump/recall actions and display assignment/revocation, transactional success/rejection receipts, audit/events/outbox, durable pulls, authenticated socket hints, real PostgreSQL tests and CI.

Reserved boundaries: Electron, Expo and edge packaging. Desktop/mobile source sketches are intentionally outside build/typecheck until supported native runtimes are installed and validated in P1. NativeWind v4 and Tailwind v3 belong to the future native client; the web console uses Tailwind v4. Shared interfaces define client storage/queue and payment/printing extensions without pretending these adapters are implemented.

Remaining before Phase 0 can be called fully complete: installed client runtime setup and physical-device verification. Two authenticated Socket.IO clients and cursor recovery are covered by integration tests. Remaining P1/P2 work includes secure pairing, persistent Dexie/SQLite adapters, sync push/snapshot and conflict UI, offline fault tests, amend/cancel commands, edge replication, inventory and operational recovery drills. No production-readiness or eight-hour offline guarantee is claimed.

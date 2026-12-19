# KDSFAC

Standalone kitchen operations foundation based on [the development blueprint](KDSFAC_DEVELOPMENT_FOUNDATION.md). Phase 0 delivers a runnable API/database vertical slice and a React development console with durable commands for enrolled displays. It has no external POS runtime or database dependency.

See [development phases and exit checks](docs/DEVELOPMENT_PHASES.md) for the current milestone and implementation order.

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
pnpm dev:manager
# In another terminal:
pnpm dev:super-admin
```

Set `SEED_PASSWORD` in `.env` before seeding. The seed uses `owner@kdsfac.local`, tenant `10000000-0000-4000-8000-000000000001`, outlet `10000000-0000-4000-8000-000000000002`. The Manager app runs at http://localhost:5173 and the Super Admin app at http://localhost:5174. The tenant-scoped Manager portal supports outlet/order operations, staff and menu setup, mobile display pairing, desktop activation and station printers. It does not render a kitchen display board; kitchen workflows run on KDS desktop and mobile. Managers sign in with email and password only; KDSFAC resolves their active tenant/outlet memberships and permissions. If an account has multiple workspaces, it chooses one after authentication. Backoffice roles see only the features granted to them. Access tokens refresh automatically while the session remains valid; signing out ends the server session and clears the visible workspace.

The Super Admin is a separate React app, identity, login and control plane at http://localhost:5174. The platform super-admin can provision and oversee tenants. Sign-in first verifies the password, then opens a separate MFA step for a six-digit authenticator code or an emailed one-time code. In development, email OTPs are printed to the API console; configure SMTP to receive them by email. Configure a private 32-byte base64url `KDS_PLATFORM_MFA_KEY`, apply migrations, then bootstrap the first account:

```sh
KDS_PLATFORM_ADMIN_EMAIL=admin@example.com \
KDS_PLATFORM_ADMIN_PASSWORD='use-a-unique-password-of-at-least-16-characters' \
pnpm platform-admin:bootstrap
```

The command prints the authenticator enrollment URI once. Store it privately and add it to an authenticator before closing the terminal. The key shown in `.env.example` is a development placeholder and must be replaced for production; production startup rejects that placeholder and non-HTTPS web origins. Platform administrators can provision KDS tenants and their first outlet owner; their tokens cannot authenticate to outlet APIs. Manager identities cannot authenticate to platform-admin APIs.

Configure outbound email with `SMTP_HOST`, `SMTP_PORT` (default `587`), `SMTP_SECURE`, optional paired `SMTP_USER`/`SMTP_PASSWORD`, and `EMAIL_FROM`. Production cloud deployments require an SMTP host and sender address. Tenant self-registration queues a confirmation for the owner and a review notification for each active Super Admin; the API retries transient email delivery failures.

To create the initial named administrators, set separate, unique passwords of at least 16 characters in `KDS_PLATFORM_ADMIN_MUNYAMAKUDZI_PASSWORD` and `KDS_PLATFORM_ADMIN_KDS_PASSWORD`, then run `pnpm platform-admin:seed-initial`. The command provisions the named accounts atomically, leaves existing accounts unchanged, and prints each new authenticator enrollment URI once. Keep the environment file private and replace the development MFA key before production.

The Manager app provides `/register` for tenant self-registration, collecting the business country and optional region and international phone number. New tenants remain `pending_payment` and their owner cannot sign in until activated by a Super Admin. Payment checkout and automatic payment confirmation are not configured yet; verify payment separately before using the Super Admin activation action. Registration notifications are sent by email; email-address verification is not currently required. Build and deploy each frontend independently with `pnpm --filter @kdsfac/manager build` and `pnpm --filter @kdsfac/super-admin build`; publish their respective `dist/` folders to the Manager and Super Admin domains. Configure each static host to fall back to its `index.html` for app paths such as `/register`. The Super Admin Manager link defaults to `https://manager.kdsfac.co.zw` in production and can be overridden at build time with `VITE_MANAGER_URL`. Configure `WEB_ORIGINS` with both exact HTTPS origins so the API permits requests from each app.

The API listens at http://localhost:4000. `/health/live` checks process health; `/health/ready` checks database access and every required migration. PostgreSQL and Redis are bound to loopback. Redis is reserved for future multi-process fan-out.

For the optional API container, migrate using the host command first, then run `docker compose -f infrastructure/docker/compose.yaml --profile api up --build -d`. Host-run API and container API use the same port; run one at a time.

## API slice

See [OpenAPI](docs/openapi/v1.json). Login returns opaque access/refresh tokens. All business mutations require a UUID `Idempotency-Key`, a bearer token and the current `X-Authority-Epoch` from `GET /api/v1/context` (the demo seed starts at 1). Scope comes from the authenticated session, never a request-body tenant/outlet claim.

1. Manager web sign-in uses `POST /api/v1/manager/auth/login` with `{email,password}`. A single active membership returns tokens; multiple memberships return a short-lived workspace challenge completed with `POST /api/v1/manager/auth/select-workspace`. Native clients retain `POST /api/v1/auth/login` with `{tenantId,outletId,email,password}`.
2. `GET /api/v1/menu/items` to discover current menu IDs.
3. `POST /api/v1/orders` with `{id,type:"takeaway",paymentPolicy:"pay_at_counter",items:[{id,menuItemId,quantity:1,notes:""}]}`.
4. `POST /api/v1/orders/:id/submit` with `{expectedVersion:1}`.
5. `GET /api/v1/kitchen/tickets`, then `POST /api/v1/kitchen/items/:itemId/start`, `/bump` or `/recall` with the current item `expectedVersion`. Recall accepts bumped items and returns the order to preparation.
6. `GET /api/v1/sync/pull?cursor=0`; persist the returned cursor and pull from it to recover missed changes. Socket.IO emits `changes.available` hints after commits.

Retry timed-out commands with the **same key and payload**. A different payload or actor with that key is a conflict. Prices are server-calculated snapshots. Bumps never change payment status. Cursors are decimal strings to preserve bigint precision. There is no event pruning in P0.

Managers can enroll station devices or issue a KDS desktop activation key from **Registered displays**. Desktop activation keys are bound server-side to the manager's tenant, outlet, stations and chosen expiry; the desktop derives its scope from the key and never asks staff to enter tenant/outlet IDs. The key is stored only as a hash on the API, kept in protected OS storage on the desktop, and the device is locked after expiration. Managers can renew an existing desktop with its device selected; renewal preserves its device identity and printer configuration, and invalidates the previous key. The seed includes one Grill station and menu item.

## Online session and view behavior

The client first loads `/api/v1/context`, then fetches only the menu/kitchen views permitted for the signed-in account. A kitchen-only account can supply its registered display credential on the login form; without one it receives an enrollment prompt instead of repeated forbidden requests. Manager/cashier sessions can leave the credential blank. An unregistered kitchen user can instead enter the one-time pairing code generated by a manager.

The context shows whether the connected node is the outlet writer. Read-only connections can inspect permitted data but cannot send commands from the console. Conflicts remain explicit; authentication refresh alone retries the exact same command once.

## Upgrade the existing foundation

Run `pnpm db:migrate` before restarting the API. Migration `002-kitchen-device-controls` adds device versions and item preparation/recall timestamps without rewriting existing records. Startup and readiness check the complete migration list. The migration grants `kitchen.start` to existing roles with `kitchen.bump`; `kitchen.recall` is granted automatically only to roles that already have both `kitchen.bump` and `devices.manage`. New development seeds include both permissions for the demo owner.

`GET /api/v1/devices` returns device `version`, `stationIds`, `revokedAt`, `printAgent` and `activationExpiresAt`. Manager-issued desktop activations are print agents automatically; manually enrolled devices register when the desktop app signs in. Managers can use `GET /api/v1/stations`, `PATCH /api/v1/devices/:id/assignments` with `{expectedVersion,stationIds}`, and `POST /api/v1/devices/:id/revoke` with `{expectedVersion,reason}`. These commands need the same idempotency and authority headers as order commands. A revoked device cannot authenticate again; assignment changes and revocation also cause its live sockets to disconnect when the outbox publishes. A valid reassigned display must explicitly reconnect and refetch its station views.

## Phase 1B: configure and operate an outlet

Apply `pnpm db:migrate` before restarting the API. Migration `003-outlet-operations` adds station versions, one-time pairing records, cancellation metadata and the new configuration/order permissions. Migration `004-platform-administrators` adds the separate KDS platform-admin identity, sessions, and audit records. Migration `005-station-printing` adds station printer configuration and durable print jobs. Migration `006-desktop-activation` adds manager-issued activation keys and per-device expiry enforcement. Migration `007-manager-outlet-access` gives existing full manager roles outlet creation access. Existing owner/manager bundles are upgraded conservatively; no development database reset or reseed is needed.

1. Under **Outlet configuration**, create/open an outlet or select an assigned outlet. The session rotates to the selected outlet.
2. Create preparation stations, then menu items with prices, currencies and station routes. Existing items can be renamed, repriced, rerouted or archived with version checks.
3. Create a cashier, cook or kitchen-manager account. The initial password must be at least 12 characters; share it privately. This UI does not reset an existing user's password.
4. Under **Registered displays**, enter a display name, select stations and generate a one-time code. On the staff display, sign in to that outlet and enter the code in **Pairing code**. It expires after five minutes and can be claimed once. Use **Refresh devices** to inspect the enrolled display and revoke/reassign it when needed.
5. Build an order with quantities and notes, **Save draft**, then **Submit order**. Saved drafts can be reopened and amended using current menu prices. A submitted order's snapshots remain unchanged by later catalog edits.
6. Select a recent draft/queued order and supply a cancellation reason. Cancellation after preparation begins is rejected. Payment and historical line records remain intact.
7. Under **Station printers**, select one enrolled display assigned to the station, enter the exact OS printer queue name and choose network/LAN, USB or Bluetooth. A submitted order queues one durable print job per routed station in the same transaction as its kitchen ticket. The desktop agent uses the installed OS printer driver; the API never connects directly to an outlet printer. Reprints are explicit, not automatic.

An agent lease that expires before acknowledgement changes the job to **uncertain** rather than silently printing it again. Verify the physical output before using **Reprint ticket**. This prevents an invisible duplicate after a device crash, but cannot provide physical exactly-once delivery.

Unenrolled sessions preserve an uncertain command in memory for **Retry same command**. Enrolled sessions instead persist their journal in IndexedDB and show explicit synchronization status. After a browser reload, sign in with the same display credential to recover that journal.

## Quality checks

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
# IndexedDB storage acceptance (requires Chrome):
pnpm test:storage
# With Google Chrome installed, use the same disposable test DB:
# TEST_DATABASE_URL=postgres://user:password@localhost:5432/kdsfac_test pnpm test:e2e
# Create a fresh disposable PostgreSQL DB, for example kdsfac_test:
TEST_DATABASE_URL=postgres://kdsfac:kdsfac@localhost:5432/kdsfac_test pnpm test:integration
```

Integration tests require a fresh database ending in `_test`; do not point them at business data. See [validation scope](docs/testing/phase-0.md), [module boundaries](docs/architecture/boundaries.md), [security gates](docs/security/baseline.md) and [restore procedure](docs/operations/restore.md).

## Scope and next steps

Implemented: strict workspace tooling, shared Zod contracts, twenty-one ADRs, SQL migration through Sequelize, reproducible seed, scoped permissions, hashed rotating sessions, authority fencing, outlet creation, manager device enrollment, server-priced order snapshots, station tickets, versioned start/bump/recall actions and display assignment/revocation, transactional success/rejection receipts, audit/events/outbox, durable pulls, scoped snapshots, IndexedDB journals/provisional views, persistent conflict recovery, authenticated socket hints, real PostgreSQL tests and CI.

Desktop: runnable Electron kitchen client with a bundled local renderer, main-process SQLite journal, manager-issued expiring activation keys protected by the OS key store, and a local OS-printer agent; see [desktop setup](apps/desktop/README.md). The desktop participates in build/typecheck. The Expo Android client now has distinct connection, pairing and kitchen screens; native-device acceptance and edge packaging remain reserved boundaries. The web manager portal uses Tailwind v4 and is online-only; durable kitchen-display workflows are reserved for desktop and mobile clients.

## Platform UI structure

Each runtime keeps its screens and components inside its own app: the Manager website lives in `apps/manager/`, and the Super Admin website organizes route-level pages in `apps/super-admin/src/pages/` and reusable interface pieces in `apps/super-admin/src/components/`. The Android app keeps lifecycle/state orchestration in `apps/mobile/app/`, with native screens and shared controls in `apps/mobile/src/screens/` and `components/`; the Electron renderer coordinates state and bridge events while screen markup and shared HTML helpers live in `apps/desktop/src/screens/` and `components/`. Platform UI must not import another platform's view code. Shared contracts and sync behavior belong in `packages/`.

Remaining before Phase 0 can be called fully complete: installed client runtime setup and physical-device verification. Two authenticated Socket.IO clients and cursor recovery are covered by integration tests. Remaining P1/P2 work includes mobile offline-sync and secure-storage acceptance, bounded offline staff identity, signed desktop distribution, physical-device/offline validation, edge replication, inventory and operational recovery drills. No production-readiness or eight-hour offline guarantee is claimed.

## P1-C: durable browser synchronization

Enrolled devices can use `POST /api/v1/sync/push` with `{protocolVersion:1,operation}` and their live bearer/device credentials. The operation carries its original ID, outlet/device IDs, authority epoch, client sequence, timestamp, command type, aggregate ID, expected version and payload. Order create/submit/amend/cancel and kitchen item start/bump/recall share the existing REST command receipt records. Retry uncertain outcomes with the exact same operation. Explicit business outcomes are `applied`, `already_applied`, `rejected` or `needs_resolution`; HTTP failures do not acknowledge a queued command.

`GET /api/v1/sync/snapshot` returns a consistent scoped view and cursor. It contains the active menu and summaries and full details for the latest 100 orders for `orders.read`, and permitted station tickets for `kitchen.read`. Kitchen-only users need an enrolled device and receive no outlet-wide event data. A future pull cursor returns `SYNC_SNAPSHOT_REQUIRED` for explicit snapshot recovery. See [ADR 019](docs/adr/019-versioned-device-sync-and-scoped-snapshots.md) and [OpenAPI](docs/openapi/v1.json) for envelope and recovery rules.

Sign in with an enrolled display credential, or claim a manager-approved pairing code in the console. **Display synchronization** then shows its persistent queue. Use **Copy reconnect credential** to privately retain the credential needed after a reload; tokens and credentials themselves remain memory-only.

With the authenticated app open, disconnect and create/amend/submit/cancel an order or start/bump/recall a ticket. Changes are saved before sending and appear as provisional. Cached prices are estimates until the server accepts them. An offline submitted draft creates no authoritative kitchen tickets until accepted. Reconnection retries the unchanged operations automatically; **Sync now** also retries uncertain outcomes.

Conflicts remain visible across reloads and pause dependent commands. **Retry original command** preserves its original version/epoch/ID. **Reload server view** refreshes canonical data without discarding the queue. **Remove from local queue** removes a known rejection/conflict and does not undo server history. Unknown outcomes must reconcile before removal. Cursor recovery preserves pending work.

Restarting the browser retains its IndexedDB journal; sign in with the same user/outlet/display credential to recover it. Fresh authentication requires connectivity, and browser site-data clearing/eviction removes local data. Fully offline startup and installed-client secure credentials are P1-D work. See [ADR 020](docs/adr/020-browser-journal-and-recovery.md).

# KDSFAC — Development Foundation & Architecture Blueprint

> **Product:** KDSFAC (Kitchen Display System Facilitator)  
> **Status:** Approved architectural baseline for implementation; product requirements remain draft until stakeholder sign-off  
> **Version:** 1.0.0  
> **Prepared:** 2026-11-06  
> **Target launch:** Zimbabwe first; designed for wider African markets  
> **Primary constraint:** Standalone product. **No runtime, database, deployment, or authentication dependency on POSFAC.**

---

## 0. How to use this document

This is the **starting specification for repository creation and Phase 0 development**. It deliberately establishes domain boundaries, stable contracts, deployment options, data ownership, and synchronization rules *before* implementing a large number of screens or features.

**Read in this order:**
1. **Architecture decisions and invariants** — rules developers must not break.
2. **Repository structure and module contracts** — the codebase to establish first.
3. **Domain and database model** — entities and relationships that should exist before UI work.
4. **Sync and concurrency protocols** — required early, not a late add-on.
5. **Phase 0 checklist** — the first executable deliverable.

**Do not interpret “future-proof” as “no future schema or code changes.”** No architecture can guarantee that. The objective is to make new features *additive*: new modules, migrations, endpoints, events, and UI routes rather than a rewrite of order processing or data ownership.

### Stable principles (non-negotiable)

- **KDSFAC owns its orders** and all business records. POSFAC is at most an optional external client of its public API.
- **One write authority per outlet at a time** for stock and kitchen state. That authority may be the outlet edge server or the cloud service, according to the outlet deployment mode.
- **Centralized stock correctness requires a reachable shared authority.** Completely disconnected devices can work provisionally, but cannot guarantee globally current inventory without preallocated quotas.
- **Everything important is durable before being acknowledged:** order commands, payments, stock movements, offline operations, integration events, and audit history.
- **Clients never mutate authoritative inventory directly.** They issue commands; a server validates and commits them within database transactions.
- **Real-time messages are notifications, not a source of truth.** Clients can always recover from missed notifications by using a durable change feed.
- **All modules enforce tenant and outlet permissions.** Never trust `tenantId`, `outletId`, or a user role merely because it appears in a request body.
- **API contracts and event schemas are versioned** and shared as schemas, not by importing server application internals.
- **Migrations are incremental and reversible where practical.** Existing business records must remain readable across deployments and supported client versions.
- **Build an end-to-end vertical slice early.** Do not implement every future feature as empty boilerplate before proving core ordering works.

---

## 1. Product definition and target boundaries

KDSFAC is a standalone kitchen operations platform that creates its own orders; routes order items to preparation stations; manages tickets, timers, recalls, and order lifecycle; tracks ingredients and menu-item inventory; works in weak or absent internet connectivity; and exposes optional integration interfaces for payment providers and order aggregators.

### 1.1 User roles

| Role | Core capability | Boundary |
|---|---|---|
| Cashier / order taker | Create and edit permitted orders; accept cash/manual payments | Outlet-scoped |
| Cook | View assigned station tickets; start, bump, and recall items | Assigned stations |
| Expediter | See all stations; verify an assembled order; mark ready | Outlet-scoped |
| Kitchen manager | Configure routing, manage stock, void/adjust with reason, oversee shifts | Outlet-scoped |
| Owner | Reports and outlet configuration | Tenant / assigned outlets |
| Platform admin | Tenant provisioning and system operations | Platform-scoped, audited |
| Integration client | Create/inspect permitted orders through public API | Restricted per credentials |

**Permissions, not hard-coded role names, are the authorization unit.** Roles are bundles of permissions so future restaurant-specific roles do not require changing every endpoint.

### 1.2 MVP versus expansion

**Phase 1 MVP:** tenant/outlet setup, authentication and device enrollment, menu, native order creation, station routing, kitchen board, item bump/recall, local persistence, sync queue, basic order payment status including cash/pay-later, essential audit history, and a two-display demonstration.

**Incremental modules already allowed by the foundation:** recipes/ingredient inventory, stock reservations, advanced payments, provider adapters, aggregators, expediter, multi-outlet administration, analytics, printers, course pacing, localization, promotions, customer-facing ordering, and optional integrations.

**Explicitly excluded from the initial product:** payroll, comprehensive accounting, card-data storage, POSFAC internal integration, custom hardware manufacturing, and direct payment switching/processing.

---

## 2. Architecture decision record (baseline)

These decisions should become individual Architecture Decision Records (ADRs) in `docs/adr/`. Changes require an ADR explaining impact, migrations, and compatibility.

| ADR | Decision | Why | Status |
|---|---|---|---|
| ADR-001 | **TypeScript modular monolith** with Express | Simple deployment, clear module isolation, later extraction possible | Accepted |
| ADR-002 | **PostgreSQL + Sequelize migrations** as authoritative persistence | Transactions, constraints, and maintainable SQL schema | Accepted |
| ADR-003 | **Cloud control plane + outlet edge capability** | Works during internet outages without losing multi-display LAN coordination | Accepted |
| ADR-004 | **One authoritative writer for each outlet** | Prevents split-brain stock and ticket mutations | Accepted |
| ADR-005 | **Command-based, idempotent sync + durable pull cursor** | Predictable retries and recovery after disconnections | Accepted |
| ADR-006 | **Transactional outbox + persistent events** | No lost critical changes between PostgreSQL commits and live fan-out | Accepted |
| ADR-007 | **REST/OpenAPI for commands and queries; Socket.IO for live hints** | Durable state through API, low-latency UI through events | Accepted |
| ADR-008 | **Separate UI implementations but shared domain contracts** | Web/Electron and React Native differ in runtime capabilities | Accepted |
| ADR-009 | **Payment and kitchen workflows are independent state machines** | Cash, pay-later, webhooks, partial refunds, and kitchen timing remain flexible | Accepted |
| ADR-010 | **Tenant isolation enforced in persistence and authorization** | Required for secure multi-tenant SaaS | Accepted |
| ADR-011 | **Explicit device enrollment and station assignment** | Prevents arbitrary devices joining a kitchen display | Accepted |
| ADR-012 | **Additive schema and API evolution** | Older deployed devices can synchronize across controlled upgrades | Accepted |

### 2.1 Recommended stack

| Concern | Initial selection | Notes |
|---|---|---|
| Runtime | Supported Node.js LTS + TypeScript | Pin exact versions in `.nvmrc`, `package.json` engines and lockfile during Phase 0 |
| API | Express, Zod, OpenAPI | Domain/services must not depend on Express objects |
| Database | PostgreSQL + Sequelize | Use transactional migrations; raw SQL allowed for specialized constraints |
| Cache/pub-sub | Redis | Never treat cache/pub-sub as durable state |
| Durable events | PostgreSQL outbox + ordered change feed | Asynchronous workers publish to Socket.IO/Redis |
| Web | React, Vite, Tailwind CSS v4 | Manager dashboard and optional browser KDS |
| Desktop | Electron + React, SQLite | Dedicated kiosk/printing and reliable local persistence |
| Mobile/tablet | React Native + Expo Router, expo-sqlite | Prefer a tested, supported Expo SDK for device requirements |
| Native styling | **NativeWind v4 (stable)** | Uses Tailwind v3 on React Native; do not force same Tailwind version as web |
| Browser offline | IndexedDB via Dexie | Browser storage is more fragile than installed app storage; test quota/eviction |
| Auth | Short-lived access tokens, rotating refresh sessions, scoped device tokens | Offline permissions need explicit policy |
| Tests | Vitest, Supertest, Playwright, device integration tests | Include fault injection and database-level concurrency |
| Repository | pnpm workspaces + Turborepo | Versioned shared packages; strict dependency boundaries |
| Deployment | Docker for API/edge; managed cloud PostgreSQL/Redis where available | Edge is the same core backend with configured deployment role |

**Compatibility note (as of 2026-11-06):** NativeWind v5 / Tailwind v4 on React Native is still presented as a pre-release. Choose stable NativeWind v4 for initial production work. Do not assert old Android/iOS support without running real-device tests against the exact Expo SDK selected.

### 2.2 Why this is not microservices

Start with one codebase and **independently defined modules**, each exposing a service interface and events. Independent services are an option later **only when justified** by scale, team boundaries, or reliability. Do not build message brokers or service discovery before they are needed.

---

## 3. Deployment topology and authority model

### 3.1 Recommended topology: cloud plus outlet-local edge

```mermaid
flowchart TB
  subgraph CLOUD[Cloud — control plane and reporting]
    API[Cloud API — Express]
    CPDB[(Cloud PostgreSQL)]
    REDIS[(Redis)]
    API --- CPDB
    API --- REDIS
  end

  subgraph OUTLET[Restaurant outlet — local network]
    EDGE[Outlet Edge API — same core backend]
    EDB[(Edge PostgreSQL)]
    CASH[Cashier App]
    GRILL[Grill KDS]
    FRYER[Fryer KDS]
    CASH <--> EDGE
    GRILL <--> EDGE
    FRYER <--> EDGE
    EDGE --- EDB
  end

  EDGE <-->|Durable replication / config / reporting| API
  EXT[External order and payment integrations] --> API
```

**Primary deployment:** edge server is the outlet's authoritative writer for orders, tickets, and stock. The cloud owns tenant provisioning, high-level administration, and cross-outlet reporting. Edge-to-cloud replication moves committed facts and approved configuration commands without giving both ends simultaneous ownership of an outlet's live stock.

**Lower-cost deployment:** an outlet without an edge server uses a **cloud-primary** writer and installed device offline queues. This is cheaper but cannot provide synchronized kitchen/stock state among disconnected devices while the WAN is down. Mark this trade-off clearly in onboarding and pricing.

**Important:** The edge server is not a separate business-logic implementation. Reuse the same `apps/api` domain services and database migrations with `DEPLOYMENT_ROLE=edge|cloud` and deployment-specific adapters. A small `apps/edge` launcher/package may provide provisioning and local operational functions, but should not duplicate order rules.

### 3.2 Connectivity behavior

| Situation | What works | Inventory guarantee |
|---|---|---|
| Normal online; edge-primary | Local kitchen operations + delayed cloud replication | Strong within outlet via edge DB |
| Internet lost; LAN + edge healthy | Multi-screen kitchen and native orders remain operational | Strong within outlet via edge DB |
| Edge not reachable; device has local DB | Create/update **provisional** orders or bumps in local queue | Not globally authoritative; conflict/oversell possible |
| Cloud-primary with internet lost | Device-local provisional operations | No multi-device strong consistency |
| Browser storage cleared or device damaged | Recover only data already synced/backed up | Unsynced data may be unrecoverable |

**No false guarantees:** Eight-hour offline operation is a design/test target for supported installed clients and adequately powered devices. It is not a guarantee against physical device loss, disk failure, or browser storage eviction.

### 3.3 Preventing split-brain and dangerous automatic failover

Every outlet has an **authority assignment**: `outlet_id`, `authority_node_id`, `authority_epoch`, and `mode=edge_primary|cloud_primary`. Mutation requests include or are checked against the current epoch. A promoted node must obtain a newer authority epoch and the former writer must be fenced before authoritative writes begin. **Never automatically make cloud and edge concurrent stock writers** merely because connectivity dropped. If the authority cannot safely be established, restrict to provisional work until an operator-mediated or otherwise proven-safe takeover succeeds.

**Replication policy:** cloud accepts edge events with globally unique event IDs, source node/stream identity, monotonically increasing stream sequence, and deduplication. Cross-outlet reporting can lag; the outlet edge's committed stock remains its source of truth during edge-primary mode. Incoming cloud payment webhooks and third-party orders for an edge-primary outlet must be stored durably in the cloud and forwarded as idempotent commands to the edge; do not bypass outlet write authority. Their kitchen effect may be delayed if the WAN is down.

### 3.4 External isolation

- POSFAC has no connection string, internal service URL, shared secret, or shared deployment inside KDSFAC.
- Any external client (including a potential POSFAC integration) uses a separate public `v1` API, independently issued integration credentials, quotas, and webhooks.
- External integration failures must be isolated with bounded timeouts, retries, and dead-letter queues.

---

## 4. Repository layout: establish this first

```text
kdsfac/
├── apps/
│   ├── api/                          # Express app, deployable as cloud or edge
│   │   ├── src/
│   │   │   ├── bootstrap/            # Config, DI/composition root, startup checks
│   │   │   ├── http/                 # Express routers, validation, auth middleware
│   │   │   ├── realtime/             # Socket.IO adapter; notification only
│   │   │   ├── workers/              # Outbox, webhook, projection, retry workers
│   │   │   ├── modules/
│   │   │   │   ├── identity/
│   │   │   │   ├── tenancy/
│   │   │   │   ├── devices/
│   │   │   │   ├── catalog/
│   │   │   │   ├── ordering/
│   │   │   │   ├── kitchen/
│   │   │   │   ├── routing/
│   │   │   │   ├── inventory/
│   │   │   │   ├── payments/
│   │   │   │   ├── integrations/
│   │   │   │   ├── synchronization/
│   │   │   │   ├── analytics/
│   │   │   │   └── audit/
│   │   │   └── main.ts
│   │   ├── tests/
│   │   └── package.json
│   ├── web/                          # React: management and optional browser KDS
│   ├── desktop/                      # Electron shell + React renderer
│   ├── mobile/                       # Expo Router: Android/iOS kitchen/tablet
│   └── edge/                         # Thin edge packaging/provisioning, if needed
├── packages/
│   ├── contracts/                    # Zod schemas, DTOs, event schema versions
│   ├── domain/                       # Pure domain values/rules, no DB/framework
│   ├── database/                     # Sequelize init, entities, migrations, seeds
│   ├── sync-core/                    # Pure sync protocol & conflict policies
│   ├── sync-client/                  # Client command queue, transport interfaces
│   ├── client-data/                  # Local data interfaces + adapters by platform
│   ├── payment-core/                # Adapter interfaces and event normalization
│   ├── design-tokens/               # Colors, spacing, typography, status tokens
│   ├── ui-web/                       # Web/Electron shared React components
│   ├── printer-core/                # ESC/POS formatting and print job contracts
│   ├── observability/               # Logger, tracing interfaces, health checks
│   ├── config/                      # Typed config schemas and feature flags
│   ├── eslint-config/
│   └── tsconfig/
├── infrastructure/
│   ├── docker/                        # Local PostgreSQL, Redis, API
│   ├── cloud/                         # IaC/deployment manifests
│   ├── edge/                          # Outlet provisioning, backup, recovery
│   └── ci/
├── docs/
│   ├── adr/
│   ├── architecture/
│   ├── openapi/
│   ├── operations/
│   ├── security/
│   └── testing/
├── tests/
│   ├── contract/
│   ├── e2e/
│   ├── concurrency/
│   ├── offline/
│   └── isolation/
├── .github/workflows/
├── .env.example
├── .nvmrc
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.base.json
├── package.json
└── README.md
```

### 4.1 Standard module shape

Every backend business module should follow a consistent pattern:

```text
modules/ordering/
├── domain/
│   ├── order.ts                   # Aggregate/state machine and invariants
│   ├── order-errors.ts
│   └── order-events.ts
├── application/
│   ├── commands/                 # Create, submit, cancel, amend
│   ├── queries/
│   ├── ordering-service.ts
│   └── ports.ts                  # Repository/event/clock interfaces
├── infrastructure/
│   ├── order-repository.pg.ts
│   └── order-event-mapper.ts
├── http/
│   ├── ordering.routes.ts
│   └── ordering.controller.ts
├── tests/
└── index.ts                       # Public API of this module
```

**Dependency rule:** `http -> application -> domain`. Infrastructure implements ports defined by application/domain. A module may call another module's **exported application service**, not directly query or mutate that module's tables. Reporting projections may read dedicated reporting views. Background workers follow the same rule.

**Important distinction:** Shared `packages/domain` contains only genuinely cross-module value objects and primitives. Do **not** move every business entity into one giant shared package. Module-specific business rules stay inside the owning module.

### 4.2 What may be shared across frontend apps

Share `contracts`, `sync-core`, tokens, transport interfaces, typed API client, and pure helpers. Share React web components between `web` and the Electron renderer. **Do not** try to share DOM-dependent UI components with React Native; build native equivalents using common tokens and behavior contracts.

### 4.3 Rules for package versioning and dependencies

- All packages are private workspace packages initially, with explicit public exports (`package.json` `exports`).
- No deep imports into another package's `src/` directories.
- Lock dependency versions; upgrade with compatibility tests.
- Generate typed API clients from OpenAPI or maintain contract-tested clients in `packages/contracts`.
- Use dependency checks in CI to prohibit circular module imports and external system coupling.

---

## 5. Domain model: define business ownership before tables

### 5.1 Aggregates and responsibilities

| Aggregate / owner | Main invariants | Emits events |
|---|---|---|
| Tenant / Outlet | Unique tenant boundaries, outlet active state and authority | `outlet.configured` |
| Catalog | Active menu item, price per currency, modifier validity | `menu.updated` |
| Order (Ordering) | Lifecycle, immutable purchased item snapshots, cancellation rules | `order.created`, `order.submitted`, `order.amended`, `order.cancelled` |
| KitchenTicket (Kitchen) | Ticket item assigned to station, bump/recall validity | `ticket.created`, `ticket.item_started`, `ticket.item_bumped`, `ticket.item_recalled` |
| Station routing | Station mapping version, device permissions | `routing.updated` |
| Stock (Inventory) | No duplicate movements, non-negative availability under strict mode | `stock.movement_posted`, `stock.low` |
| Payment (Payments) | Verified gateway event, confirmed/partial/refunded totals | `payment.confirmed`, `payment.refunded` |
| Device (Devices) | Identity, activation, assignment, last sync cursor | `device.enrolled`, `device.revoked` |
| Sync operation (Sync) | Idempotency and deterministic resolution | `sync.operation_applied`, `sync.operation_rejected` |

### 5.2 Order state machine

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> submitted
    draft --> cancelled
    submitted --> preparing
    submitted --> cancelled: authorization + policy
    preparing --> ready: all required items bumped
    preparing --> cancelled: manager exception
    ready --> completed
    ready --> preparing: recall / rework
    ready --> cancelled: manager exception
    completed --> [*]
    cancelled --> [*]
```

`order.status` is a coarse business projection. Individual `kitchen_ticket_items` have their own states (`queued`, `preparing`, `bumped`, `recalled`) and timing. **Do not infer payment state from order state.** A paid order may be cancelled and refunded; a prepared order may be awaiting payment.

**Amendment rule:** before kitchen work begins, edits may update order items with an audit event. Once work begins, amendments generate explicit add/remove/void kitchen actions rather than silently deleting work already seen by cooks.

**Recall rule:** bump and recall are not physical inventory corrections. Inventory movements are posted according to a configured policy (e.g., on order submission, kitchen start, or consumption) and are compensated separately if justified. This avoids double-deducting stock when a cook bumps the same item twice.

### 5.3 Inventory rules

- Stock tracks units (e.g., grams, millilitres, each), canonical conversion rules, and immutable ledger movements.
- Model **on-hand**, **reserved**, and **available** (`available = on_hand - reserved`) explicitly; projections are rebuildable from movements.
- Recipe ingredient usage and finished-item stock are different models; avoid subtracting both unless a configured recipe policy intends it.
- Stock decreases use one database transaction and a conditional update or row lock.
- Every stock movement links to a unique business cause (`source_type`, `source_id`, `source_line_id`) with a uniqueness constraint.
- Corrections create compensating movements; do not silently overwrite historical ledger entries.
- Offline, isolated device stock effects remain **provisional** until an authority accepts them.

### 5.4 Payment rules

- Payment is **not** required for every order to enter the kitchen. Outlet policy may specify `pay_before_prepare`, `pay_at_counter`, or `pay_later`.
- A gateway webhook is untrusted until provider-specific signature/verification checks pass. A digital payment pending verification must never be shown as confirmed, especially during WAN outages.
- Verified financial events are deduplicated by `(provider, provider_event_id)` and reconciled to an authorized outlet/order.
- Store normalized amount in minor currency units where appropriate, ISO currency code, provider transaction ID, and event time; never store PAN/CVV/card details.
- Cash confirmation uses explicit staff permission and audit information.
- Refunds, reversals, partial payments, and chargebacks are modeled as financial operations—not overwritten booleans.

---

## 6. Database foundation and schema conventions

### 6.1 Shared columns and constraints

Use UUID primary keys for business entities (a client can generate an offline UUID). Include `tenant_id`, and `outlet_id` on outlet-scoped records, plus `created_at`, `updated_at` and `version` where mutation concurrency matters. Use UTC timestamps; display in configured outlet timezone. Store prices with currency; use **integer minor units** for conventional payment amounts, plus exact decimal/NUMERIC quantities for inventory.

**All outlet-level records must be proven to belong to their tenant.** Enforce using composite foreign keys or validated transactional relationships where applicable, not just application guesses. Add unique tenant-scoped indexes. Use soft deletion only when justified; audit/ledger records are append-only. Define retention and legal holds separately from operational screen cleanup.

For future scale, include `(tenant_id, outlet_id, status, created_at)` and change-stream indexes selectively based on measured queries. Do not preemptively partition every table.

### 6.2 Recommended table groups (create in migration order)

| Group | Tables | Important fields / constraints |
|---|---|---|
| Identity / tenancy | `tenants`, `outlets`, `users`, `roles`, `permissions`, `role_permissions`, `user_outlet_roles` | Unique email scope policy, tenant/outlet FK |
| Sessions/devices | `refresh_sessions`, `devices`, `device_station_assignments`, `device_keys` | Revocation, enrollment, last heartbeat, station assignment |
| Authority | `outlet_authorities`, `replication_streams` | `authority_node_id`, `authority_epoch`, `mode`, sequence |
| Catalog | `menu_categories`, `menu_items`, `modifier_groups`, `modifiers`, `menu_item_modifier_groups`, `menu_prices` | Outlet menu version, price/currency, archive flag |
| Stations | `stations`, `station_routes`, `station_route_rules` | Priority/default route; effective config version |
| Orders | `orders`, `order_items`, `order_item_modifiers`, `order_adjustments`, `order_status_events` | Idempotency source, item price/name snapshot, quantity, version |
| Kitchen | `kitchen_tickets`, `kitchen_ticket_items`, `kitchen_item_events`, `course_holds` | Links to order lines; station ID; timestamps; version |
| Inventory | `inventory_items`, `stock_locations`, `stock_balances`, `stock_movements`, `stock_reservations`, `recipes`, `recipe_ingredients`, `stock_thresholds` | Unique cause constraint, transaction-safe balances |
| Payments | `payments`, `payment_transactions`, `provider_webhook_events`, `gateway_configs` | Encrypted credentials ref; unique provider event key |
| Sync / events | `client_operations`, `entity_changes`, `outbox_events`, `outbox_deliveries`, `device_sync_cursors`, `edge_replication_cursors`, `idempotency_records` | Client operation uniqueness, durable replay, stream cursors |
| Integrations | `integration_clients`, `external_order_mappings`, `webhook_subscriptions`, `webhook_deliveries` | Idempotent external mappings; scoped API credentials |
| Compliance / analytics | `audit_logs`, `event_projection_cursors`, `shift_metrics` | Actor/action/correlation, rebuildable aggregates |

**Do not create all the feature tables in Phase 0.** Approve their ownership and naming now, but initially migrate the tenancy, identity, devices, catalog, ordering, kitchen, authority, sync/event and audit tables needed for a working vertical slice. Add remaining tables in additive migrations as their module is implemented.

### 6.3 Essential conceptual relationships

```mermaid
 erDiagram
    TENANTS ||--o{ OUTLETS : owns
    TENANTS ||--o{ USERS : includes
    OUTLETS ||--o{ DEVICES : registers
    OUTLETS ||--o{ STATIONS : has
    OUTLETS ||--o{ ORDERS : has
    ORDERS ||--|{ ORDER_ITEMS : contains
    ORDERS ||--o{ KITCHEN_TICKETS : generates
    KITCHEN_TICKETS ||--|{ KITCHEN_TICKET_ITEMS : contains
    ORDER_ITEMS ||--o{ KITCHEN_TICKET_ITEMS : routes_into
    STATIONS ||--o{ KITCHEN_TICKET_ITEMS : prepares
    OUTLETS ||--o{ STOCK_BALANCES : holds
    INVENTORY_ITEMS ||--o{ STOCK_BALANCES : represents
    INVENTORY_ITEMS ||--o{ STOCK_MOVEMENTS : tracks
    ORDERS ||--o{ PAYMENTS : accepts
    DEVICES ||--o{ CLIENT_OPERATIONS : submits
```

### 6.4 Minimum example columns

```sql
-- Illustrative schema only: implement through Sequelize migrations.
CREATE TABLE orders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  order_number text NOT NULL, -- human readable, scoped to outlet
  order_type text NOT NULL CHECK (order_type IN ('dine_in','takeaway','delivery')),
  status text NOT NULL,
  payment_policy text NOT NULL,
  table_label text,
  source text NOT NULL DEFAULT 'native',
  currency_code char(3) NOT NULL,
  total_minor bigint NOT NULL DEFAULT 0,
  version bigint NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outlet_id, order_number)
);

CREATE TABLE client_operations (
  id uuid PRIMARY KEY,            -- client-generated idempotency key
  tenant_id uuid NOT NULL,
  outlet_id uuid NOT NULL,
  device_id uuid NOT NULL,
  authority_epoch bigint NOT NULL,
  operation_type text NOT NULL,
  entity_id uuid,
  base_version bigint,
  payload_json jsonb NOT NULL,
  result_json jsonb,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  processed_at timestamptz,
  UNIQUE(device_id, id)
);
```

Before using this as a migration, add the necessary foreign keys (including tenant/outlet scope verification), enums/check constraints, indexes and a migration rollback plan. This example demonstrates conventions, **not** a complete production schema.

### 6.5 Database migration policy

1. Each migration has one logical objective and an integration test.
2. Add new columns/tables before deploying code that requires them (**expand**).
3. Deploy readers that understand old and new records; migrate/backfill asynchronously if needed.
4. Deploy new writers; remove old columns or contracts only after supported older clients are retired (**contract**).
5. Snapshot/restore exercises must be part of release testing. Local edge databases need backup/restore as much as cloud does.

---

## 7. API contracts and naming rules

### 7.1 API conventions

- Base path: `/api/v1` with OpenAPI 3.1 description in `docs/openapi/`.
- JSON timestamps use ISO 8601 UTC; IDs are UUID strings; amounts include currency.
- Authenticated identity/tenant/outlet are resolved by middleware and permission checks; do not accept arbitrary client-selected tenant IDs.
- Client mutation commands supply `Idempotency-Key` or durable `operationId` as appropriate.
- Mutable entity commands supply `expectedVersion` or `If-Match`; respond `409 CONFLICT` when stale.
- Enforce pagination, consistent validation errors, rate limits, and correlation/request IDs.
- Use `201` for a created entity, `202` for accepted asynchronous operations, and deterministic operation receipt responses.
- Do not expose Sequelize models directly over the API. Use DTOs and strict parsing.

### 7.2 Essential routes

| Module | Routes | First milestone |
|---|---|---|
| Identity | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /me` | P0/P1 |
| Devices | `POST /devices/enroll`, `GET /devices`, `PATCH /devices/:id/assignments`, `POST /devices/:id/revoke` | P1 |
| Menu | `GET /menu/items`, `POST /menu/items`, `PATCH /menu/items/:id` | P1 |
| Orders | `POST /orders`, `GET /orders`, `GET /orders/:id`, `POST /orders/:id/submit`, `POST /orders/:id/amend`, `POST /orders/:id/cancel` | P1 |
| Kitchen | `GET /kitchen/tickets`, `POST /kitchen/items/:id/start`, `POST /kitchen/items/:id/bump`, `POST /kitchen/items/:id/recall` | P1 |
| Stations | `GET /stations`, `POST /stations`, `PUT /stations/:id/routes` | P1 |
| Sync | `POST /sync/push`, `GET /sync/pull?cursor=...`, `GET /sync/snapshot` | P1 |
| Inventory | `GET /inventory/balances`, `POST /inventory/movements`, `GET /inventory/movements` | P2 |
| Payments | `POST /payments`, `GET /payments/:id`, `POST /payments/webhooks/:provider`, `POST /payments/reconcile` | P3 |
| Integrations | `POST /integrations/v1/orders`, `GET /integrations/v1/orders/:id` | P3 |
| Analytics | `GET /analytics/prep-times`, `GET /analytics/stations` | P4 |
| Operations | `GET /health/live`, `GET /health/ready`, `GET /health/consistency` (protected) | P0/P2 |

**Avoid ambiguous ticket actions:** a kitchen bump endpoint changes ticket/item preparation state, not the original monetary order line or payment status.

### 7.3 Example order creation request

```http
POST /api/v1/orders
Authorization: Bearer <access-token>
Idempotency-Key: 8f0ee9e5-1056-48d7-94e0-9f596ce4bb1f
Content-Type: application/json
```

```json
{
  "id": "b2b41a25-89a6-4c9f-98c6-6c67e7f8e602",
  "outletId": "fe3db02d-c70a-435b-aac0-fc43fbbf6266",
  "type": "takeaway",
  "paymentPolicy": "pay_at_counter",
  "items": [
    {
      "id": "3276fcf3-aefb-493a-af7c-974b0f7a4ad5",
      "menuItemId": "bbf6c214-f28c-4c0a-9cfd-a9b563e23a10",
      "quantity": 2,
      "notes": "No onions"
    }
  ]
}
```

The server loads the authoritative menu prices, validates item availability/permissions, snapshots the selected names/prices/modifiers, and calculates totals. **Never trust amounts supplied by a client.** The `outletId` is authorized against the user/device's assigned outlet. The request ID makes offline replay idempotent.

### 7.4 Error shape

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "Order was updated by another device",
    "details": { "currentVersion": 7 },
    "requestId": "req_01"
  }
}
```

Other durable error codes include `NOT_AUTHORIZED`, `INVALID_TRANSITION`, `INSUFFICIENT_STOCK`, `OUTLET_AUTHORITY_CHANGED`, `PAYMENT_UNVERIFIED`, `OPERATION_ALREADY_APPLIED`, and `SYNC_CURSOR_EXPIRED`.

---

## 8. Offline-first synchronization: design before screens

### 8.1 There are two different sync layers

1. **Device sync:** Installed/browser client ↔ authority (edge for edge-primary outlets; cloud for cloud-primary). Devices maintain cached views and durable pending operations.
2. **Outlet replication:** Edge authority ↔ cloud control/reporting service. Sends committed outlet events and receives authorized configuration/integration commands. It does **not** merge two competing writers for the same outlet.

These protocols should use separate names, credentials, cursors, and metrics to avoid accidentally confusing device-local operations with authoritative edge replication.

### 8.2 Device-side storage model

Each platform implements the same storage interface:

```ts
interface LocalStore {
  transaction<T>(work: (tx: LocalTransaction) => Promise<T>): Promise<T>;
  putOperation(op: PendingOperation): Promise<void>;
  getPendingOperations(limit: number): Promise<PendingOperation[]>;
  applyServerChanges(changes: ChangeEvent[], cursor: string): Promise<void>;
  getCursor(stream: string): Promise<string | null>;
}
```

Implementations: Electron `SQLite`, React Native `expo-sqlite`, web `IndexedDB/Dexie`. Never use browser `localStorage` as the source of truth for orders. Ensure local operations and optimistic changes are committed atomically to local storage before the UI considers them saved.

Use secure platform storage for tokens; do not put payment gateway secrets in client local databases. On the web, inform operators that browser data can be cleared or evicted. Prefer installed desktop/tablet clients for critical offline kitchens.

### 8.3 Operation envelope

```json
{
  "operationId": "58e3fe32-70f1-4cf9-ad0e-78ee4e50dc11",
  "deviceId": "dc4fa50c-64dc-4a9c-963d-a7df84c874e9",
  "outletId": "fe3db02d-c70a-435b-aac0-fc43fbbf6266",
  "authorityEpoch": 12,
  "clientSequence": 304,
  "createdAt": "2026-11-06T18:00:00Z",
  "type": "kitchen.item.bump",
  "aggregateId": "d04f3799-8d7a-46cc-87c2-5d33f2c46f5a",
  "expectedVersion": 6,
  "payload": { "itemId": "d04f3799-8d7a-46cc-87c2-5d33f2c46f5a" }
}
```

**Device push algorithm:**

1. Write operation and optimistic view to the local database in one local transaction.
2. Queue in device order; retry with backoff and jitter when authority is reachable.
3. Authority verifies device, permissions, outlet, epoch, idempotency, aggregate version, and transition.
4. Authority commits business mutation, durable event, audit log, and operation result in **one PostgreSQL transaction**.
5. Return a receipt: `applied`, `already_applied`, `rejected`, or `needs_resolution` with canonical versions/changes.
6. Atomically apply the receipt to local storage, remove/mark the acknowledged operation, and update the materialized view.
7. Pull canonical changes since last cursor, always handling duplicates.

**Never drop an operation merely because an HTTP request timed out.** It may have committed. Repeat the same `operationId` until a receipt is obtained.

### 8.4 Pull/change-stream contract

A stream cursor is **opaque to clients** and identifies a durable ordered server change position. Use outlet-scoped ordered events, e.g., `(stream_id, sequence)`; a separately replicated edge stream needs its own source identity and sequence. **Allocate stream sequence positions under a transactional per-stream lock/counter (or another proven commit-ordered scheme)** so concurrent transactions cannot make a later committed event visible before an earlier uncommitted event and accidentally advance a client past it. Do not assume PostgreSQL `BIGSERIAL` or timestamps alone provide commit order. Do not use a timestamp alone as a sync cursor.

```http
GET /api/v1/sync/pull?cursor=<opaque-cursor>&limit=200
```

```json
{
  "changes": [
    {
      "eventId": "4fa45bce-cb8a-4936-b3d1-62a78105a2f8",
      "streamSequence": 2458,
      "entityType": "kitchen_ticket_item",
      "entityId": "d04f3799-8d7a-46cc-87c2-5d33f2c46f5a",
      "entityVersion": 7,
      "eventType": "ticket.item_bumped",
      "data": { "status": "bumped" }
    }
  ],
  "nextCursor": "opaque-next-cursor",
  "hasMore": false
}
```

If a cursor is too old, return `SYNC_CURSOR_EXPIRED` and a **versioned snapshot** plus new cursor. The snapshot must represent a consistent point in the same stream; otherwise, events may be missed during snapshot generation. Maintain retention long enough for expected disconnection windows and monitor cursor age.

### 8.5 Conflict policy by domain (do not use naive last-write-wins)

| Operation | Conflict handling |
|---|---|
| Create order with new UUID | Accept once if permissions, outlet and catalog policy permit; otherwise reject with actionable reason |
| Amend an order | Compare expected version; merge only provably non-overlapping changes or return conflict for human review |
| Bump same item twice | Idempotent no-op if already bumped; preserve first canonical bump time |
| Recall bumped item | Validate state, authorization, and configurable recall window against server time |
| Update menu/routing config | Manager-authoritative versioned update; old devices refresh definitions |
| Stock decrement | Server transaction; reject insufficient stock in strict mode, or record explicit exception/shortage per policy |
| Payment confirmation | Only verified provider event or authorized cash action; never infer confirmation from offline client claim |
| Cancel/void after preparation | Manager override with reason; issue compensating operations where policy requires |

Unresolvable conflicts are held in a **visible resolution queue** and never silently discarded. Preserve both proposed and canonical state and the staff identity when possible.

### 8.6 Network and event delivery

WebSocket/Socket.IO events are low-latency **hints** (`order.changed`, `ticket.changed`, `inventory.changed`, `sync.required`). Each notification contains a durable `eventId` or stream cursor. On reconnect, client **pulls from its last committed cursor**, even if Socket.IO connection recovery reports success. The persistent change feed—not the socket transport—prevents missed updates.

### 8.7 Outbox sequence

Within one database transaction: save business mutation → append change/event record → append outbox record → commit. Worker publishes outbox deliveries to Redis/Socket.IO, marking delivery status and retrying failures. Consumers deduplicate by event ID. Design for **at-least-once delivery with idempotent effects**, rather than promising exactly-once network delivery.

---

## 9. Security, tenancy, and device management

### 9.1 Authorization baseline

Define permission strings at Phase 0, for example:

```text
orders:create orders:read orders:amend orders:cancel
kitchen:read kitchen:bump kitchen:recall
stations:manage menu:manage inventory:adjust
payments:confirm_cash payments:refund payments:configure
outlets:manage users:manage devices:enroll devices:revoke
analytics:read integrations:manage
```

Always check permission **and** tenant/outlet scope server-side. Station-filtered views must also verify device station assignment; filtering a query parameter is not authorization.

### 9.2 Device identity

- Enroll a device using a time-limited manager-approved code or QR pairing process.
- Issue a revocable device credential tied to outlet, device type and allowed station IDs.
- Show enrolled device inventory, last seen, software version, and remote revoke.
- Set offline authentication policy: cached encrypted session with bounded TTL, optional local staff PIN; privileged stock adjustments/refunds may require online reauthentication.
- Include stolen-device and logout handling; do not depend on a permanent shared kitchen password.

### 9.3 Network and secrets

- TLS for all internet traffic; deploy HTTPS/WSS for local LAN where possible with a provisioned local trust model and certificate lifecycle.
- Encrypt gateway credentials using server-side keys/KMS or equivalent secret-management service; never put them in web/mobile bundles.
- Use short-lived access tokens, refresh rotation and server-side session revocation.
- Store minimal customer personal data; protect audit logs and secrets; retain only necessary data.
- Avoid claiming browser IndexedDB data is fully encrypted at rest under every OS/browser. Evaluate encryption per runtime and document limitations.
- Secure payment webhooks with provider-specific signatures, replay windows and provider event deduplication.
- Separate cloud and outlet-edge database credentials and storage; back up and test restores.

### 9.4 Isolation from POSFAC

CI should fail if KDSFAC code imports POSFAC packages, uses POSFAC internal URLs/credentials, shares production DB connections, or depends on POSFAC availability during startup, tests or deployment.

---

## 10. Feature extension contracts

Each future feature should extend an existing module through a new command/query/event or add a new module that subscribes to domain events. **Do not introduce direct table mutations across module boundaries.**

| Future feature | Extension path; no foundational rewrite required |
|---|---|
| Aggregator orders | `integrations` adapter normalizes external payload into `ordering.createOrder` command; unique `(source, external_order_id)` |
| More payment gateways | Add a `payment-core` adapter and provider-specific webhook verifier; preserve normalized transaction contract |
| Restaurant reservations/tables | Add `table_management` module; refer to `table_id` and a display snapshot on orders |
| Course pacing | Add `course_holds` and kitchen release commands; preserve base ticket item state |
| Ingredient recipes | Add recipe mappings, inventory movement policy and reservation commands |
| Printer fallback | Subscribe to ticket events, generate idempotent print jobs; never print solely due to transient heartbeat miss without dedupe |
| Analytics | Project immutable business events to reporting tables; kitchen latency snapshots remain auditable |
| Multi-currency | Currency per transaction/price list; no implicit cross-currency arithmetic; explicit exchange-rate records for reporting |
| Localization | Translation keys and locale-aware amounts/times; keep canonical state codes and timestamps language-neutral |
| External POS integrations | Public integration client calls documented endpoint; no shared databases or synchronous dependency |
| White-labeling / branding | Tenant-scoped themes and feature flags; do not fork business logic per customer |
| More regions | Regional payment adapters, tax/localization policies, configurable retention and data residency |

### 10.1 Payment adapter contract (conceptual)

```ts
export interface PaymentProviderAdapter {
  provider: string;
  verifyWebhook(rawBody: Uint8Array, headers: Record<string, string>): Promise<VerifiedProviderEvent>;
  normalizeVerifiedEvent(event: VerifiedProviderEvent): NormalizedPaymentEvent;
  createPaymentIntent?(request: CreatePaymentRequest): Promise<PaymentInitiation>;
  queryTransaction?(providerReference: string): Promise<ProviderTransactionState>;
  refund?(request: RefundRequest): Promise<RefundResult>;
}
```

Separate verification from normalization; retain raw webhook payload only under a defined security and retention policy. Cash is a first-class **internal payment method**, not a fake external webhook provider.

### 10.2 Domain event envelope

```ts
export interface DomainEvent<T = unknown> {
  eventId: string;
  schemaVersion: number;
  type: string;
  tenantId: string;
  outletId: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  occurredAt: string;
  correlationId: string;
  causationId?: string;
  payload: T;
}
```

Changes to event payloads must be additive where possible; consumers should support old versions for the agreed compatibility window. Add explicit upcasters for breaking domain event changes.

---

## 11. Operational requirements and acceptance targets

These are targets to validate against real hardware and representative networks, not promises that can be guaranteed by architecture alone.

| Category | Initial target / verification |
|---|---|
| LAN responsiveness | p95 order-submit-to-ticket-visible < 500 ms in controlled LAN test; monitor end-to-end timestamps |
| Cloud availability | 99.5% monthly service SLO initially; outlet edge continues through WAN outage |
| Online convergence | Healthy subscribed devices reconcile within 1 second after authority commit under tested load |
| Offline operation | Installed kitchen client operates ≥8 hours without WAN; pending queue survives process restart |
| Concurrent stock | 50 competing display operations never create duplicate committed stock movements or violate strict stock constraints |
| Scale | Design for ≥50 devices/outlet and ≥500 outlets/region; load test before contractual guarantees |
| UI | 100 active tickets, touch targets ≥44 px, high contrast, glove-friendly interaction |
| New staff usability | Untrained cook can identify and bump an assigned ticket within 60 seconds in a usability test |
| Data integrity | 0 lost acknowledged operations, 0 double-applied idempotency keys, audited rejected conflicts |
| Observability | p50/p95/p99 command latency, replication lag, pending outbox, oldest device cursor, sync failures, stock conflicts |
| Isolation | POSFAC stopped/uninstalled during complete KDSFAC test suite; KDSFAC never attempts to call it |

### 11.1 Required tests before a production pilot

- **Concurrent reservations/decrements:** parallel SQL operations with exact expected final ledger and balances.
- **Crash after DB commit/before HTTP response:** retry same command; result remains applied once.
- **Crash after DB commit/before WebSocket send:** reconnect pulls event from durable stream.
- **Two device offline edits to one ticket:** canonical conflict and resolution behavior follows policy.
- **Internet outage with healthy edge:** all LAN stations keep receiving orders and remain inventory-consistent.
- **Edge outage:** clients show provisional state and reconnect safely without split-brain promotion.
- **Device restart during offline queue:** operations persist and re-send with same IDs.
- **Cloud/edge reconnect and duplicate replication:** dedupe by source stream/event ID.
- **Stale authority epoch:** writes are rejected or become provisional until authority is established.
- **Webhook repeat, reordered events, invalid signature:** no duplicate/false payment confirmations.
- **Tenant separation:** cross-tenant IDs and forged outlet claims never expose or mutate data.
- **Migration compatibility:** older supported clients synchronize after server upgrade.
- **Complete POSFAC isolation:** no network/service/database coupling.

---

## 12. Phase 0 — repository and foundation first

> **Definition of Phase 0 complete:** A developer can clone the repo, start local services, apply migrations, authenticate, create an outlet and registered device, submit a test order through the API, see a durable event, consume a cursor, and run contract/integration tests—with no POSFAC installed.

### P0-A — Repository and tooling

- [ ] Create a **new KDSFAC repository**, not a POSFAC subdirectory.
- [ ] Add pnpm workspace, Turborepo, root TypeScript and strict lint/typecheck settings.
- [ ] Set Node LTS, exact package versions, a committed lockfile, and `.env.example` (no real secrets).
- [ ] Create `apps/api`, `apps/manager`, `apps/super-admin`, `apps/desktop`, `apps/mobile` and core packages from Section 4.
- [ ] Add local Docker Compose for PostgreSQL, Redis, and optional API.
- [ ] Add `README.md` development commands and environment checks.

### P0-B — Architecture / contracts

- [ ] Add ADR-001 through ADR-012 with explicit rationale.
- [ ] Set stable UUID, money, UTC time, status enums, event and error envelope schemas.
- [ ] Write OpenAPI endpoints for auth, menu, orders, kitchen, devices and sync.
- [ ] Implement `packages/contracts` with Zod schemas and generated/exported types.
- [ ] Enforce code boundaries with lint/import rules and package exports.
- [ ] Define compatibility windows for offline clients and event schema versions.

### P0-C — Database and auth

- [ ] Add Sequelize migration runner and reproducible local seed.
- [ ] Implement `tenants`, `outlets`, `users`, permissions/roles, sessions and devices.
- [ ] Implement authority metadata, outbox, client-operation receipts and durable change feed tables.
- [ ] Implement minimal catalog, order and kitchen tables needed for the first vertical slice.
- [ ] Add transactions, unique constraints, tenant-scoped indexes and optimistic version columns.
- [ ] Add login, token rotation, permission checks, scoped device enrollment.

### P0-D — First end-to-end vertical slice

- [ ] Cashier API creates one order, with server-calculated menu prices and item snapshots.
- [ ] Submit command creates appropriate station tickets transactionally.
- [ ] Kitchen bump command changes item state and appends audit/outbox events.
- [ ] Simulate two subscribed displays and verify state update plus cursor recovery.
- [ ] Repeat commands with same idempotency keys and verify no duplicates.
- [ ] Prove KDSFAC starts and works while POSFAC is not running.

### P0-E — CI / quality gates

- [ ] CI jobs: format, lint, typecheck, build, migrations, tests, security dependency scan.
- [ ] Contract tests ensure client/server request and event schema compatibility.
- [ ] Database concurrency and atomic outbox tests.
- [ ] Structured logs with request/operation IDs; health/readiness endpoints.
- [ ] Container health checks and documented restore procedure.

### Baseline developer commands (implement scripts, then validate)

```bash
# Recommended commands to expose in the root package.json.
corepack enable
pnpm install
pnpm infra:up         # start local postgres/redis containers
pnpm db:migrate
pnpm db:seed           # local dev only
pnpm dev:api
pnpm dev:manager
pnpm test
pnpm lint
pnpm typecheck
```

These are **script names to create during Phase 0**, not a claim that this Markdown document already includes runnable code. When setting up React Native, use Expo's supported package-install command and confirm all peer dependencies for the chosen SDK.

---

## 13. Feature implementation order after Phase 0

| Phase | Goal | Exit gate |
|---|---|---|
| **P1 — Kitchen MVP** | Cashier, kitchen screen, station routing, device enrollment, reliable local queue | Two physical devices handle create → prepare → bump and restart offline |
| **P2 — Distributed coordination** | Deploy edge role, robust replication, inventory ledger, sync conflict UI | WAN disconnect with healthy LAN/edge keeps stock accurate |
| **P3 — Payments and integrations** | Cash, local gateway adapter(s), verified webhooks, public order API | Duplicate webhooks and order pushes are idempotent; refunds tested |
| **P4 — Operations** | Analytics, multi-outlet, alerts, expediter, printable tickets | Manager can administer >1 outlet, report prep metrics |
| **P5 — Market expansion** | Additional providers, locales, currencies, configurable regional policy | Pilot accepted in a second deployment context |
| **P6 — Hardening** | Load, offline-fault injection, backups, security, staged rollout | Production gates met and rollback/restore exercised |

**Do not delay all hardening until P6.** Security, idempotency, durability and tenancy tests begin in P0; P6 is final validation at production scale.

---

## 14. Development conventions and PR acceptance rules

1. **No feature without an owner module.** A new feature gets a domain owner, commands/queries, events, persistence migration if needed, and tests.
2. **No cross-module repository access.** Use explicit application services/events.
3. **No business logic inside Express controllers, React components, or Socket.IO handlers.**
4. **No stock state changes outside the inventory transaction service.**
5. **No order/item change outside an authenticated command and audit trail.**
6. **No WebSocket-only synchronization.** Durable pull must recover the same outcome.
7. **No silent last-write-wins for financial, order, stock, or kitchen mutations.**
8. **No public integration bypass of RBAC, idempotency, or tenant ownership.**
9. **No schema breaking change without expand/contract and supported-client compatibility tests.**
10. **No new production provider without signature-verification and replay-protection tests.**
11. **No release that introduces POSFAC runtime dependencies.**
12. **Never trust client totals, prices, elapsed time, or payment confirmation.**
13. **Keep features behind tenant/outlet-aware flags** when a rollout or migration requires coordination.
14. **Persist system timestamps and event IDs for observability** before enabling large-scale analytics.
15. **Document relevant ADR and API changes in the same PR** as the implementation.

### 14.1 Pull request checklist

- [ ] Domain owner and permission documented
- [ ] Request/response and event schemas updated, versioned if needed
- [ ] Database migration/backfill/rollback considered
- [ ] Idempotency, concurrency and offline replay paths tested
- [ ] Tenant isolation and input validation tested
- [ ] Logging, audit and health metrics appropriate to the feature
- [ ] React Native and Electron hardware constraints considered
- [ ] No POSFAC internal references or shared deploy resources

---

## 15. Ready-to-use coding-agent implementation brief

Copy this into a development ticket or AI coding assistant when beginning Phase 0:

> **Task:** Initialize the KDSFAC standalone monorepo according to `KDSFAC_DEVELOPMENT_FOUNDATION.md`. Start with the base foundation, not the full product. Use pnpm workspaces, Turborepo, TypeScript, Express, PostgreSQL + Sequelize migrations, Redis, React/Vite, Electron, React Native/Expo, Zod and OpenAPI. Enforce modular-monolith boundaries, tenant/outlet scope, stable domain contracts, idempotency, optimistic concurrency and a transactional outbox. Create the folder layout in Section 4 and the minimum P0 tables in Section 6. Set up Docker Compose and working root scripts. Implement the minimal vertical slice: authenticate → create order → submit/order station routing → view ticket → bump item → pull durable changes. Include integration/concurrency tests and architecture guardrails. The API must support configured edge/cloud deployment roles without duplicating business logic. Never import or call POSFAC. Document every important decision as an ADR. Do not scaffold empty production payment/analytics modules beyond interface boundaries unless required for this slice. Deliver runnable code, seed data, setup instructions, and test results.

### First commit sequence

1. `chore: initialize standalone workspace and tooling`
2. `chore: add domain contracts, ADRs and dependency guards`
3. `feat: add tenancy, identity, device and authority foundations`
4. `feat: add initial catalog, ordering and kitchen migrations`
5. `feat: implement idempotent order submission and durable outbox`
6. `feat: add kitchen bump command, socket notifications and sync cursor`
7. `test: add isolation, concurrency and recovery integration tests`
8. `docs: add local setup, restore, deployment roles and API reference`

---

## 16. Decisions to resolve before the first production pilot

These are **configuration or product decisions**, not reasons to redesign the core architecture:

- Per-outlet **edge hardware** choice and minimum CPU/RAM/storage; whether outlet purchases an edge box or KDSFAC includes one in a supported appliance.
- First production platform priority: Android tablets and Electron are recommended; iOS can follow after SDK/platform validation.
- First payment provider selection in Zimbabwe and merchant onboarding/legal/compliance review.
- Exact stock-deduction policy: on order submit, reserve then consume, or on kitchen preparation.
- Whether kitchen preparation is allowed for unpaid digital payment attempts in a particular outlet.
- Device credentials/certificates, offline login TTL, local access/remote revocation policy.
- Supported browser storage guarantees and whether web KDS is marked **online-preferred** rather than fully resilient offline.
- Backups, retention, recovery time objective (RTO), recovery point objective (RPO), and disaster recovery tests.
- Data-hosting jurisdictions, taxes and privacy compliance for expansion countries.
- Supported client version compatibility window and forced-update policy.

Make each a written ADR or rollout policy rather than a hidden assumption.

---

## 17. Definition of architectural success

KDSFAC has a sound foundation when **all** of the following are demonstrably true:

- A new feature can be developed in its owning module with additive schemas/contracts, not a change to all existing screens and tables.
- The same validated ordering and inventory service runs in cloud-primary and edge-primary modes, with exactly one authoritative writer per outlet.
- A device can lose network, restart, reconnect and recover state without duplicating successful commands.
- Every online display converges from a durable ordered change feed; sockets accelerate updates but are not required to recover correctness.
- Two concurrent inventory requests cannot commit conflicting stock deductions beyond configured policy.
- Payment integration can be changed without changing order lifecycle logic.
- Every record and query respects tenant/outlet scope and permission checks.
- KDSFAC independently starts, deploys, upgrades, and operates with POSFAC completely unavailable.

---

## 18. Authoritative engineering references (review during implementation)

- PostgreSQL locking and concurrency: https://www.postgresql.org/docs/current/explicit-locking.html
- Socket.IO delivery guarantees: https://socket.io/docs/v4/delivery-guarantees
- Socket.IO connection recovery limitations: https://socket.io/docs/v4/connection-state-recovery
- Expo SQLite and persistence: https://docs.expo.dev/versions/latest/sdk/sqlite/
- NativeWind stable docs: https://www.nativewind.dev/docs
- NativeWind v5 release status: https://www.nativewind.dev/v5

---

**Implementation recommendation:** Begin with **P0** exactly as described, using a **cloud + outlet-local edge-capable modular monolith**, PostgreSQL transactions, a durable sync change feed, and strict module boundaries. **Deliver the working order-to-kitchen vertical slice before adding advanced payments, reporting or integrations.** This is the lowest-rewrite path for the proposed product—not a claim that no future migrations or architectural evolution will ever be necessary.

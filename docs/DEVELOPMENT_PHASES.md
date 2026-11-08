# KDSFAC development phases

This is the delivery checklist for the approved [foundation blueprint](../KDSFAC_DEVELOPMENT_FOUNDATION.md). Work proceeds through small executable milestones. A milestone is accepted only when its contracts, implementation, relevant migration, automated checks and documented demonstration agree. A placeholder directory is not a completed client. Passing automated checks does not certify physical devices or production operation.

## Working rules

1. Finish the active milestone's exit checks before starting the next milestone's features.
2. Keep the existing order-to-kitchen slice working. Run format, lint/boundary checks, typecheck, build, unit tests and the PostgreSQL regression suite after relevant changes.
3. Run browser checks for user-facing changes. Use a disposable test database; never wipe or test against the development/business database.
4. Keep an explicit record of manual, hardware and operational checks that have not been performed. Do not convert targets into guarantees.
5. Update this checklist and the relevant API/ADR/runbook in the same change. Add migrations before deploying readers/writers that need them.
6. Start later phases only when their dependencies pass. Production pilot acceptance additionally requires the complete security, recovery and real-device gates.

## Current checkpoint

The API/database foundation and kitchen/device-control slice are implemented and covered by automated tests. The browser supports a durable command journal and scoped recovery for enrolled sessions. Full blueprint P0/P1 acceptance still includes runnable installed clients and physical two-device/offline verification; those remain tracked below and are not claimed complete.

**Completed milestones: P1-A, P1-B and P1-C.** P1-C automated and Chrome acceptance gates passed on 2026-11-08. **Active milestone: P1-D — installed kitchen clients.**

P1-C connects enrolled browser sessions to a native IndexedDB journal, authenticated versioned push and consistent scoped snapshots. Queued commands survive browser restart and fresh authentication; provisional views, durable conflict review, cursor recovery and atomic snapshot acknowledgment are verified. The browser requires a loaded authenticated app to queue while disconnected, and the same user/outlet/display credential to reopen its journal. Installed-client identity, fully offline startup and physical-device verification remain P1-D gates.

| Milestone                              | Working deliverable                                                                                                                                      | Exit checks                                                                                                                                                                          | Status                                                            |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Foundation API/database                | Scoped auth, authorities, menu snapshots, ordering, routing, preparation actions, device management, audit/outbox/pull                                   | Fresh install and upgrade retain data; concurrent/retried commands apply once; tenant/outlet/station checks pass                                                                     | Automated baseline verified                                       |
| P1-A — online sessions and views       | Login, rotating refresh, logout, permission-based views, enrolled kitchen login, live outlet/authority context                                           | Concurrent expiry shares one rotation; retry keeps command identity; cook never loads cashier endpoints; wrong writer disables mutations; manager/cook/cashier browser flows pass    | Verified: unit, API and Chrome gates                              |
| P1-B — configure and operate an outlet | Manager outlet/station/menu setup, staff permission bundles, secure device pairing, cashier basket/notes, explicit order amendment/cancellation policies | Configure an outlet without SQL/seeds; route multiple items across stations; deny unauthorized changes; protect purchased snapshots; enroll/revoke through the UI                    | Verified: configuration, staff, pairing, basket and policy gates  |
| P1-C — durable device synchronization  | Versioned push/snapshot, IndexedDB adapter, transactional pending operations and provisional views, conflict UI                                          | Browser restart retains queued commands; timeout/replay applies once; conflicts remain visible; snapshot/cursor recovery converges; no cached privileges bypass server authorization | Verified: unit, API, storage and 17 Chrome checks                 |
| P1-D — installed kitchen clients       | Runnable Electron and selected Expo/Android client, SQLite adapters, enrollment and secure token storage                                                 | Two physical displays create → prepare → bump/recall; restart while offline; queue survives; validate supported hardware, SDKs and an eight-hour outage exercise                     | In progress: desktop/SQLite increment; native acceptance pending  |
| P2-A — edge coordination               | Provision one outlet authority, durable edge/cloud replication and operator-controlled fencing                                                           | WAN loss with healthy LAN keeps displays coordinated; duplicate replication is harmless; stale epochs cannot write; takeover fences the former writer                                | Pending installed-client MVP                                      |
| P2-B — inventory                       | Recipes, stock ledger/reservations and an explicit deduction policy                                                                                      | Fifty competing operations preserve stock invariants and unique business causes; compensations are audited; offline effects stay provisional until accepted                          | Pending P2-A                                                      |
| P3 — payments/integrations             | Cash financial operations, selected verified gateway adapter, public integration credentials                                                             | Kitchen/payment state remain independent; duplicate/reordered webhooks reconcile once; signatures, refunds and provider timeouts are tested                                          | Pending kitchen/authority/inventory gates and provider selection  |
| P4 — operations                        | Multi-outlet management, preparation reporting, alerts, expediter and printers                                                                           | Manager administers multiple outlets; reports reconcile to events; printer jobs deduplicate; backup/restore and operator recovery are rehearsed                                      | Pending core workflows                                            |
| P5 — expansion                         | Additional locales, regional policies, providers and currency/retention configuration                                                                    | Pilot accepted in a second deployment context; no implicit cross-currency calculations                                                                                               | Pending first-market pilot                                        |
| P6 — pilot hardening                   | Load/fault tests, security review, monitoring, rollback and staged rollout                                                                               | Meet measured SLOs and hardware targets; restore drill passes; unresolved pilot gates closed                                                                                         | Continuous checks throughout; final production acceptance pending |

## P1-A acceptance checklist

- [x] Add authenticated, tenant/outlet-scoped `/api/v1/context` with current authority and connected-server write capability.
- [x] Keep access/refresh/device credentials in memory; never store them in localStorage or logs.
- [x] Rotate one refresh token for concurrent expired requests and preserve the original command body, operation key and epoch when retrying after authentication refresh.
- [x] Handle empty `204` logout responses; revoke the session and clear local views. Ignore responses from earlier logins.
- [x] Load menu, kitchen and manager data only when the authenticated permission bundle allows it.
- [x] Explain enrollment requirements for kitchen-only users and send the supplied device credential on scoped requests.
- [x] Show current outlet context and disable commands when this server is not the assigned writer. Do not automatically reissue commands across authority changes.
- [x] Unit/fault tests and real PostgreSQL/API regression tests pass.
- [x] Headless browser gate passes manager workflow, expired-session recovery, authority changes, logout, cook enrollment states and cashier/mobile layout.
- [x] Record final build, lint, typecheck and browser evidence in the validation runbook.

Manager-approved one-time pairing is implemented in P1-B; direct display-credential entry remains a development compatibility option. Browser credentials still require reauthentication/pairing after reload. Persistent/offline identity requires the supported-client policy in P1-C/P1-D.

## P1-B acceptance checklist

- [x] Add and verify incremental migration 003 without resetting existing business data.
- [x] List/switch assigned outlets with session rotation and cleared device scope; create a fresh outlet through the manager UI.
- [x] Create/rename versioned stations; create/update/archive menu items with validated outlet-owned routes.
- [x] Preserve purchased names, prices, notes and station snapshots after catalog edits.
- [x] Create bounded cashier/cook/manager staff bundles without granting permissions the creator lacks; never expose password material.
- [x] Generate manager-approved five-minute pairing codes, store only hashes and atomically enroll exactly one authenticated display with approved stations.
- [x] Pair, reassign and revoke displays through the UI. Reject expired/reused codes and stale/foreign configuration.
- [x] Build a multi-item basket with quantities/notes; save/reopen/amend drafts, display server totals and submit routed tickets.
- [x] Cancel drafts or queued orders with a reason, retain money/history and remove cancelled tickets from the active board. Reject cancellation after preparation begins.
- [x] Preserve frozen in-memory command identity for explicit retry after an uncertain cashier/pairing response.
- [x] Pass unit, PostgreSQL/API, browser, formatting, lint/boundary, typecheck and build gates. Record evidence in the testing runbook.

P1-B configures a new outlet after an owner is provisioned. Tenant self-signup, staff password reset/revocation, custom permission editing, post-preparation waste/stock compensation and durable browser identity are separate gates. P1-C adds the enrolled-browser journal and provisional offline commands; installed-client offline identity remains P1-D.

## P1-C acceptance checklist

- [x] Versioned push uses existing command receipts, permissions, device-scope checks and authority fencing.
- [x] Scoped snapshots contain a consistent cursor/view and bounded full order details for offline drafts.
- [x] IndexedDB upgrades retain existing operations; sequence allocation, journal writes and snapshot acknowledgment are transactional.
- [x] Provisional order/kitchen views derive from one atomic journal/snapshot/receipt read.
- [x] Successful receipts survive a failed snapshot fetch; unknown outcomes replay with the same ID, payload and epoch.
- [x] Rejections/conflicts survive reload, pause the queue and require explicit retry/removal; recovery does not rebase commands.
- [x] A persistent Chrome profile retains queued drafts through a real browser restart and fresh authentication.
- [x] Lost-response replay applies once; cursor recovery preserves conflicts; device revocation prevents queued mutation and cached privilege restoration.
- [x] Complete the final combined browser, storage, unit, PostgreSQL, format, lint, typecheck and build gates and record evidence.

The browser queues only after live login and enrollment. Tokens/credentials remain memory-only. Copy the reconnect credential privately before reload; the same user/outlet/display must authenticate before journal replay. Fully offline startup, native SQLite and secure installed-client credentials remain P1-D gates. Browser storage clearing/eviction is outside the restart-retention guarantee.

## P1-D desktop increment

- [x] Replace the Electron placeholder with a pinned runtime and bundled local kitchen screen.
- [x] Add a main-process SQLite durable-store adapter with rollback, scope isolation and restart retention.
- [x] Isolate renderer permissions and expose only validated kitchen/session/queue IPC commands.
- [x] Implement opt-in protected device credentials; require key-store availability before pairing.
- [x] Record the final native runtime regression and workspace checks for this increment.
- [ ] Validate real OS key-store approval, signed upgrades and platform-specific behavior.
- [ ] Build/install the selected Expo/Android client with a matched SDK and SQLite/secure storage adapters.
- [ ] Implement and verify bounded offline staff identity/session restoration.
- [ ] Validate two physical displays and supported kiosk/touch hardware.
- [ ] Complete the eight-hour outage, restart and operational recovery exercise.

The desktop can open its local screen and retain queued work while the API is unavailable. Fresh authentication is still required before replay after restart. P1-D remains in progress; neither source scaffolds nor passing automated checks certify physical-device operation.

## Repeatable browser gate

Install Google Chrome, or provide its executable with `BROWSER_EXECUTABLE`. The pinned `playwright-core` driver uses an isolated headless browser profile and does not reuse personal browser sessions or install a browser automatically.

```sh
TEST_DATABASE_URL=postgres://user:password@localhost:5432/kdsfac_test pnpm test:e2e
```

The runner creates an isolated schema, seeds test-only users, starts API and Vite on temporary ports, runs visible UI flows, writes screenshots under ignored `artifacts/e2e/`, then closes its servers/browser and removes its test schema. The target database must end in `_test`. The development `.env` is not used for database selection.

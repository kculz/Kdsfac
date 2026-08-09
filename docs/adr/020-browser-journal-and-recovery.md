# ADR 020: browser journal, provisional views and recovery

Status: accepted for P1-C.

## Durable browser scope and identity

An authenticated enrolled console automatically opens IndexedDB for its tenant, outlet, actor and device. Unenrolled sessions retain the online command path and can pair through the console. Access/refresh tokens and the device credential stay in memory; they are never written into IndexedDB or localStorage. The explicit **Copy reconnect credential** action lets an operator privately retain the credential needed to sign in to the same display after a reload. One-time pairing alone cannot recover a lost credential. A manager can revoke that display and approve a new pairing when needed.

Reload or browser restart requires live authentication and the same enrolled credential before replay. Cached permissions never authenticate a user. After authentication, live context bounds cached menu/order/station visibility before any provisional view is shown. Fully offline browser startup/authentication and secure installed-client credentials belong to P1-D. P1-C guarantees a retained journal across a normal browser restart, not access when browser site data has been cleared or evicted.

## Transactional journal and views

IndexedDB schema version 2 upgrades the original storage adapter without deleting its operations. Per-scope sequence allocation and immutable operation insertion share one transaction. The queue stores only allowed order/kitchen commands, each with its original ID, aggregate version, authority epoch and payload. An atomic read of the snapshot, journal and receipts derives provisional views; no second independently updated optimistic cache can disagree with the journal.

Order snapshots include full details for the latest 100 orders so saved drafts can reopen while disconnected. Estimates use cached menu prices and remain explicitly provisional until accepted. Submitting an offline draft does not manufacture authoritative kitchen tickets. Only server snapshots supply routed tickets.

A successful push receipt is persisted while the operation stays in the journal. Receipt and pending projection remain available if the next snapshot fails. The operation is acknowledged only in the same transaction that installs the authoritative snapshot. This prevents a successful command disappearing from both the queue and the visible state after a crash or lost snapshot response.

## Reconciliation and conflicts

One controller coalesces concurrent sync attempts; Web Locks serialize reconciliation among tabs sharing a scope. Pending operations keep client-sequence order. A known rejection or conflict pauses the journal and remains visible across reloads. It is not retried automatically, discarded, rebased to a new version or moved to a new authority epoch.

Operators can retry the unchanged original command, reload the server view without altering the journal, or remove an explicitly rejected/conflicted operation from the local queue. Removing it does not undo server history; dependent operations can themselves need review. Unknown outcomes cannot be removed through this UI: they must first be reconciled with the original operation identity.

Outlet-wide readers pull changes and then replace the bounded view with a consistent snapshot. Kitchen-only devices recover through scoped snapshots. A cursor ahead of the current stream triggers an authenticated snapshot reset while preserving queued operations and conflict receipts. A snapshot from another actor/outlet/device cannot be installed. Ordinary snapshots cannot move the stored cursor backwards.

Server authorization, device assignments, revocation, optimistic versions, idempotency and fencing apply again on every push. Auth/device read failures clear the visible session rather than retaining access from cached privileges. Closing a session or switching outlets fences late synchronization results from modifying its journal or the new workspace.

## Limits

The browser application must already be loaded and authenticated to queue while disconnected. The API needs connectivity for authentication and final acceptance. Configuration/staff/pairing changes use the online path. Snapshot data is bounded to recent orders and currently visible tickets. Browser storage durability is subject to the browser's site-data policy; no physical-device, eight-hour outage, edge coordination or production-readiness claim follows from this milestone.

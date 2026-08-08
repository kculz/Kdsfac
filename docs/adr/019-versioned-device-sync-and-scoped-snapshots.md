# ADR 019: versioned device push and scoped snapshots

Status: accepted for P1-C; browser journal/recovery policy is defined in ADR 020.

## Decision

`POST /api/v1/sync/push` accepts protocol version 1 and one immutable pending operation from an enrolled device. Its operation ID and authority epoch replace the REST idempotency/epoch headers. Session authentication supplies tenant, outlet, actor and permissions; the envelope must match the authenticated device and outlet. The server never trusts cached permissions, dates or client sequence as authorization or business ordering.

The composition layer dispatches only order create/submit/amend/cancel and kitchen start/bump/recall through their owning services. Payloads use existing contracts. For creates the aggregate ID matches the payload ID and expected version is zero. Other commands carry expected version only in the envelope. Administrative commands and credentials are excluded from this protocol.

The command runner and its durable fingerprint/receipt table are shared with REST. A lost push response can be retried with the exact operation; successful repeats report `already_applied`. Same-key changed commands conflict. Business version/transition/authority/key conflicts report `needs_resolution`; other domain rejections report `rejected`. Durable business rejections inside the command transaction replay their original error. Authentication, malformed protocol/payload, unavailable infrastructure and unknown server errors remain HTTP failures, never false acknowledgments. Preflight permission/device/authority failures are re-evaluated against current server state rather than inserted as durable business receipts.

`GET /api/v1/sync/snapshot` returns protocol version, session context, stream watermark, active menu, current kitchen tickets and summaries/full details for the latest 100 orders. Menu/orders require outlet-wide `orders.read`; tickets require `kitchen.read` and respect current device station assignments. Kitchen-only clients must be enrolled. Historical orders outside the bounded recent list remain available through their authorized REST query; this is not a full historical export.

Snapshots take a shared lock on the outlet authority row, then refresh device scope and execute all view reads in that transaction. Mutations hold an exclusive lock on the same row. Therefore configuration, ticket views and cursor describe one committed state, including assignment changes. Snapshot reads do not mutate or acknowledge pending operations.

The outlet-wide event feed remains restricted to `orders.read`. Kitchen-only clients recover through scoped snapshots rather than receiving other stations' event payloads. A future cursor yields `SYNC_SNAPSHOT_REQUIRED`, allowing explicit snapshot recovery after database restore or a damaged local cursor. Events are not pruned yet.

## Consequences and remaining work

No database migration is needed: existing receipts, stream sequencing and authority locks provide the required consistency. Snapshot reads hold the outlet lock while querying; measure latency before expanding their data volume or concurrency.

`ApiSyncTransport` validates envelopes and responses and uses the live in-memory session/device credential. Authentication refresh preserves the serialized envelope, including its original epoch. Receiving a receipt with a different operation ID is an error. The enrolled console uses `DurableSession` for journal persistence, scoped snapshot recovery, provisional views and conflict handling (ADR 020). The older generic `reconcile` helper remains a low-level outlet-wide event-feed adapter; kitchen-only clients use the durable session’s scoped snapshot path. Physical offline acceptance and installed-client runtime/identity remain P1-D gates.

# ADR-018: Draft amendment and preparation-safe cancellation

Status: Accepted

Date: 2026-11-06

## Decision

A draft may replace its lines through a versioned, audited amendment. The server validates current active menu records and calculates new snapshots and totals. Submission freezes purchased names, prices, notes and routing; no endpoint silently rewrites submitted lines.

Cancellation requires permission, expectedVersion and a nonblank reason. It is allowed for drafts and submitted orders whose items are still queued. Once any preparation, bump or recall has occurred, cancellation is rejected until an explicit waste/stock policy and the corresponding financial operations are implemented.

Queued cancellation sets the order to cancelled and marks its tickets cancelled_at, with events and audit in the same transaction. Ticket-item history remains intact, and the active board excludes cancelled tickets. This avoids introducing a breaking kitchen-item enum for supported clients. Payment state and amounts are retained, not automatically refunded or marked paid.

## Consequences

The cashier UI supports a multi-item basket, notes, draft saves/reloads/amendments, submission and queued cancellation. A network timeout retains the frozen command body/key in memory for an explicit retry. A browser restart is not a durable queue; P1-C owns that guarantee. Once inventory reservations or payments exist, their cancellation compensation must be explicitly coordinated before these workflows expand. Applying a refund or deleting historical lines is not an implicit cancellation action.

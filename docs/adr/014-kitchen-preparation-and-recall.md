# ADR-014: Kitchen preparation and recall policy

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Allow start from queued/recalled, bump from queued/preparing/recalled, and recall only from bumped. A direct queued bump preserves compatibility with the P0 client. Explicit kitchen.start, kitchen.bump and kitchen.recall permissions control each action. Start retains the first started_at timestamp; recall records the latest recalled_at and clears the active bumped_at; immutable events preserve every transition. Ordering rejects actions on draft, cancelled or completed orders and projects ready only when all required items are bumped. Prices, payment state and stock remain independent. Migration 002 is additive and maps existing permission bundles conservatively.

## Consequences

Keep API v1 and event schema v1 additive. Older clients can continue bumping items. Apply migrations before new server code; run upgrade, concurrency, authorization and durable replay tests with every change.

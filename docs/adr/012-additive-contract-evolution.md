# ADR-012: Additive contract evolution

Status: Accepted

Date: 2026-11-06

## Decision and rationale

API v1 and event schema v1 are the initial contract. Support client 0.1.x until a published migration policy changes it. Keep old events readable; never silently prune cursors. Additive migrations precede new writers.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

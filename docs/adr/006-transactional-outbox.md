# ADR-006: Transactional outbox

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Commit business state, audit, ordered event and outbox together. Worker sends at-least-once hints; clients recover through durable pulls.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

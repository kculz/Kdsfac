# ADR-005: Idempotent commands and durable cursors

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Persist scoped command fingerprints and canonical results. Domain failures roll back to a savepoint, then commit a rejected receipt and audit entry; replay returns the same conflict. Transport/authentication and authority errors do not consume a command key. Allocate cursor numbers while holding the transactional authority lock to preserve commit ordering. Keep receipts at least 90 days.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

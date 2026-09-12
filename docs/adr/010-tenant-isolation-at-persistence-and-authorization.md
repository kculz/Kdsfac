# ADR-010: Tenant isolation at persistence and authorization

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Resolve scope from server sessions. Composite foreign keys enforce tenant/outlet ownership; permissions are loaded from scoped roles. Database credentials remain trusted server-only credentials; RLS is a future defense-in-depth decision.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

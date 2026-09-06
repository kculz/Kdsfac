# ADR-001: TypeScript modular monolith with Express

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Keep HTTP adapters thin and business services independent of Express. This reduces deployment complexity while preserving module service boundaries.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

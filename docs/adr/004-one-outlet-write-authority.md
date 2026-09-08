# ADR-004: One outlet write authority

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Lock outlet authority metadata during mutations. Match node identity, deployment mode and authority epoch. Promotion requires fencing the old writer; no automatic WAN-loss takeover.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

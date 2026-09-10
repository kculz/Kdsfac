# ADR-007: REST commands and Socket.IO hints

Status: Accepted

Date: 2026-11-06

## Decision and rationale

REST is authoritative. Socket hints contain only outlet invalidation metadata. A socket disconnects after 60 seconds to require reauthentication; reconnecting clients pull from their saved cursor.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

# ADR-011: Explicit device enrollment

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Manager permission is required to register a client-generated high-entropy device credential and station assignments. Persist only its hash. Device-bound requests require a valid user session too. Versioned assignment and revocation commands and manager console controls are implemented in the next increment (ADR-013). Pairing codes, enrollment UI and offline policy remain P1.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

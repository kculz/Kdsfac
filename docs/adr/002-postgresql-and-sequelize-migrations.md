# ADR-002: PostgreSQL and Sequelize migrations

Status: Accepted

Date: 2026-11-06

## Decision and rationale

Use PostgreSQL transactions and composite foreign keys. The versioned SQL migration executes through Sequelize under a migration lock; production rollback restores a backup rather than dropping business data.

## Consequences

This decision is part of the Phase 0 baseline. A change requires a new ADR covering migration, compatibility, and operational impact.

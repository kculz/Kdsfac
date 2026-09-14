# ADR-013: Device scope revalidation under authority lock

Status: Accepted

Date: 2026-11-06

## Decision and rationale

HTTP authentication is necessary but insufficient for queued mutations: the display may be reassigned or revoked while its request waits. Reload active device status and station scope after acquiring the same authority lock used by manager commands. Fail closed if a device-aware command runner lacks this validator. Device IDs and station arrays in an earlier principal are not authorization for a later commit. Published management events disconnect the affected device room; at-least-once notification and manual reconnect remain part of the client contract.

## Consequences

Keep API v1 and event schema v1 additive. Older clients can continue bumping items. Apply migrations before new server code; run upgrade, concurrency, authorization and durable replay tests with every change.

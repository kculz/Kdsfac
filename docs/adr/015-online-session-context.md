# ADR-015: Online session context and permission-aware clients

Status: Accepted

Date: 2026-11-06

## Decision

Expose a scoped authenticated context describing the principal, outlet, active authority epoch/mode/node and connected server's write capability. Resolve scope from the session, not request parameters. The UI loads only permitted views, while the API continues to enforce all permissions and device assignments.

Use a shared memory-only online API client. Concurrent requests that encounter expired access tokens share a single rotating refresh request. An authentication retry preserves the original body, idempotency key, device credential and authority epoch. Do not automatically replay network timeouts or authority conflicts. An older login's delayed response cannot overwrite a newer login or a signed-out workspace.

Logout accepts an empty 204 response and clears local credentials/views even if the server cannot be reached. Server-side invalidation is confirmed only when logout succeeds. The device credential is omitted from user-session logout so a revoked display does not prevent the staff member ending their own session.

## Consequences

This closes online session/view gaps; it does not implement an offline queue, pairing protocol or persistent native identity. Credentials remain memory-only and re-entry is required on browser reload. Device pairing, restart-safe operations and installed runtime storage remain separate milestone gates. Additive context/DTO contracts are published with the REST documentation and exercised by unit, API and browser tests.

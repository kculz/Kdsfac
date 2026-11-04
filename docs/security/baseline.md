# Security baseline and pilot gates

User and device identities are separate. A user session provides tenant/outlet scope and permissions; an optional `X-Device-Token` additionally restricts kitchen queries and actions to assigned stations. Device enrollment accepts a client-generated 32-byte cryptographically random base64url credential, over TLS. Its hash is stored; the plaintext credential is never in a command receipt, event or audit. Refresh tokens rotate once under a row lock. Logout revokes both tokens in a session. Access TTL is 15 minutes; refresh TTL is seven days. Tokens are opaque random values stored hashed server-side.

Kitchen-only users cannot pull outlet-wide order events. Their device can use invalidation hints and refetch assigned ticket views. Kitchen-only staff must present a registered device token to view or change tickets. Users with outlet-wide order visibility can use the manager development console without a device token.

Before a pilot: require HTTPS/WSS and enrollment pairing codes; implement device last-seen records, bounded offline sessions, login lockouts/distributed rate limits, secure native token storage and protected operator dashboards. Browser tokens are memory-only. The demo seed refuses production mode. Do not expose demo PostgreSQL/Redis ports or credentials publicly.

The single-process rate limiter assumes direct traffic; configure trusted proxies explicitly for the deployed network. Never blindly enable `trust proxy`. Generic internal errors hide database internals from clients; logs must be access-controlled and redacted by the production log sink.

Dependency audit baseline: no known production vulnerabilities at implementation time. `sequelize>uuid` is pinned to CommonJS-compatible 11.1.1 to replace its vulnerable 8.x transitive dependency; Sequelize uses the compatible v1/v4 exports. Database transaction tests verify this override. Re-run audits in CI; do not silently ignore advisories.

Manager commands for station assignment and revocation use device versions, scoped IDs and the outlet authority lock. Device-bound business commands reload active device status and station assignments after acquiring that same lock, so an earlier authenticated request cannot use an old assignment after a management change commits. A revoked device is denied even when retrying a previously acknowledged command. Existing user-only manager sessions are independent of the display credential.

The outbox disconnects sockets in a device-specific room for `device.revoked` and `device.assignments_updated`. Delivery is asynchronous and at least once; a duplicate event may disconnect a recently reconnected display again. Clients must reconnect deliberately after assignment changes, then refetch their authorized views. Multi-process fan-out remains deferred; the current process applies these disconnections to its local sockets.

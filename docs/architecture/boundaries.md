# Ownership and dependency rules

HTTP adapters call exported application services. Ordering owns order and line snapshots; kitchen owns tickets and preparation transitions; catalog owns current prices; identity owns authentication; synchronization owns receipts, audit emission, outbox and cursors; tenancy owns outlet provisioning; devices owns enrollment, assignments and revocation; routing owns station queries and scope validation.

Small P0 services live in each module's `index.ts`; split these into application/domain/infrastructure directories when their complexity requires it. Do not create empty modules for future features. Repositories use the shared Sequelize connection; services never access another module's repositories. Ordering coordinates catalog and kitchen through exported methods in the same transaction.

The per-outlet authority lock currently serializes mutations, providing simple, correct stream ordering. Measure throughput before replacing it with finer locks and a proven commit-ordered feed. This is not a claimed 500-outlet load test.

The import guard blocks frontend-to-server dependencies, pure-domain runtime dependencies, cross-module internal imports, forbidden external platform imports/URLs, and cycles between module service imports. It is a baseline source guard; a full TypeScript resolution graph can replace it as the repository grows.

Only outbox invalidation hints cross Socket.IO; they contain no business payload. Every hint is recoverable by pull. Installed client queues, sync push/snapshot, stream retention, device cursor tracking, Redis fan-out and edge/cloud replication are future work. Redis is provisioned but deliberately unused in this single-process foundation.

The composition root injects identity's device-scope revalidation service into the command runner. Revalidation runs under the outlet authority lock; synchronization never reaches into the device repository itself. Ordering coordinates item transitions and the resulting order progress in the same transaction, rejecting terminal-order actions through a savepoint rollback.

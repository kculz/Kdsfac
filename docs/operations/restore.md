# Backup and restore

Back up each authoritative cloud or edge database independently using PostgreSQL 18 tools:

```sh
pg_dump --format=custom --file=kdsfac.dump "$DATABASE_URL"
createdb kdsfac_restore
pg_restore --no-owner --dbname=kdsfac_restore kdsfac.dump
```

Restore into a new database first. Run readiness and integrity checks; compare counts of orders, order items, changes, outbox rows and audit records. Rehearse the vertical slice using a test identity. Backups contain personal data and token/credential hashes: encrypt them, restrict access and use an agreed retention policy.

Before switching an outlet to a restored database, fence its former writer and obtain a new authority epoch. Never run restored and original nodes as simultaneous writers. Do not promote a stale backup while the former authority is reachable. Track RPO and RTO from a timed restore drill before a pilot.

`db:rollback` refuses a destructive initial-schema drop. Later additive migrations must describe reversal or compensating migration. A successful backup command alone is not a verified restore.

## Migration 002 reversal

The migration runner applies the ordered manifest transactionally under a PostgreSQL advisory lock. Startup and readiness reject incomplete migration sets. Migration 002 only adds nullable timestamps, defaulted device metadata and permissions; rollback to the older application can leave those additions in place. Do not drop columns or revoke granted permissions while the new server/client version remains active. A destructive schema reversal still requires the verified backup procedure above.

## Migration 003

Migration 003 is additive: station versions, ticket cancellation timestamps, pairing tables and permission grants. Apply it before the updated API. A rollback to older application code is unsafe once queued cancellations exist, because older board queries do not filter cancelled_at; use a forward fix or a verified restore/fenced recovery. Do not drop pairing or business-history records while clients still depend on their receipts.

## Browser journal recovery

A restored stream can be behind a browser cursor. The enrolled console handles `SYNC_SNAPSHOT_REQUIRED` by loading an authenticated scoped snapshot and resetting only its view/cursor. Pending operations and conflict receipts remain intact. **Reload server view** provides the same recovery under the synchronization lock. Neither path rebases an operation to a new version/epoch or changes its ID.

An old-epoch command after fencing remains a visible conflict. Review its business outcome before explicitly retrying the original command or removing a known rejection from the local queue. Removing a local entry does not undo server history. Do not clear browser site data as cursor recovery: doing so removes unsent work. Reopening a retained journal requires the original user/outlet/display credential and fresh authentication; native offline identity and a full operational restore drill remain separate P1-D/pilot gates.

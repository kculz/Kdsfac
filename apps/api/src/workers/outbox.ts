import type { Database } from "@kdsfac/database";
import type { Server } from "socket.io";
// At-least-once hints. A crash after emit can repeat a hint; clients always pull durable changes.
export async function publishOutbox(db: Database, io: Server) {
  return db.transaction(async (tx) => {
    const batch = await db.rows(
      "SELECT * FROM outbox_events WHERE published_at IS NULL ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED",
      {},
      tx,
    );
    for (const row of batch) {
      if (
        [
          "device.revoked",
          "device.assignments_updated",
          "device.activation_renewed",
        ].includes(row.event_json.type)
      ) {
        io.in(
          `device:${row.tenant_id}:${row.outlet_id}:${row.event_json.aggregateId}`,
        ).disconnectSockets(true);
      }
      io.to(`${row.tenant_id}:${row.outlet_id}`).emit("changes.available", {
        outletId: row.outlet_id,
      });
      await db.exec(
        "UPDATE outbox_events SET published_at=now(),attempts=attempts+1 WHERE id=:id",
        { id: row.id },
        tx,
      );
    }
    return batch.length;
  });
}

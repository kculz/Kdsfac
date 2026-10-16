import "dotenv/config";
import { createServer } from "node:http";
import { attachRealtime } from "./realtime/server.js";
import { Database } from "@kdsfac/database";
import { readConfig } from "@kdsfac/config";
import { log } from "@kdsfac/observability";
import { createApp } from "./http/app.js";
import { publishOutbox } from "./workers/outbox.js";
const config = readConfig(process.env),
  db = new Database(config.DATABASE_URL);
await db.assertMigrationsCurrent();
const { app, identity } = createApp(db, {
  nodeId: config.NODE_ID,
  role: config.DEPLOYMENT_ROLE,
  origin: config.WEB_ORIGIN,
});
const server = createServer(app),
  io = attachRealtime(server, identity, config.WEB_ORIGIN);
let running = false;
const timer = setInterval(() => {
  if (running) return;
  running = true;
  publishOutbox(db, io)
    .catch((err) =>
      log("error", "Outbox publish failed", { error: String(err) }),
    )
    .finally(() => {
      running = false;
    });
}, 250);
server.listen(config.PORT, () =>
  log("info", "KDSFAC listening", {
    port: config.PORT,
    role: config.DEPLOYMENT_ROLE,
    nodeId: config.NODE_ID,
  }),
);
async function stop() {
  clearInterval(timer);
  await new Promise<void>((resolve) => io.close(() => resolve()));
  await db.close();
}
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());

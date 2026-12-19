import dotenv from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
});
dotenv.config();
import { createServer } from "node:http";
import { attachRealtime } from "./realtime/server.js";
import { Database } from "@kdsfac/database";
import { readConfig } from "@kdsfac/config";
import { log } from "@kdsfac/observability";
import { createApp } from "./http/app.js";
import { publishOutbox } from "./workers/outbox.js";
import { deliverPendingEmails } from "./workers/email-outbox.js";
const config = readConfig(process.env),
  db = new Database(config.DATABASE_URL);
await db.assertMigrationsCurrent();
const { app, identity, emailService } = createApp(db, {
  nodeId: config.NODE_ID,
  role: config.DEPLOYMENT_ROLE,
  origin: config.WEB_ORIGINS,
  platformMfaKey: config.KDS_PLATFORM_MFA_KEY,
  environment: config.NODE_ENV,
  smtp: {
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    user: config.SMTP_USER,
    password: config.SMTP_PASSWORD,
    from: config.EMAIL_FROM,
  },
});
const server = createServer(app),
  io = attachRealtime(server, identity, config.WEB_ORIGINS);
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
let deliveringEmails = false;
const emailTimer =
  config.DEPLOYMENT_ROLE === "cloud"
    ? setInterval(() => {
        if (deliveringEmails) return;
        deliveringEmails = true;
        deliverPendingEmails(db, emailService)
          .catch((err) =>
            log("error", "Email outbox processing failed", {
              error: String(err),
            }),
          )
          .finally(() => {
            deliveringEmails = false;
          });
      }, 5000)
    : undefined;
server.listen(config.PORT, () =>
  log("info", "KDSFAC listening", {
    port: config.PORT,
    role: config.DEPLOYMENT_ROLE,
    nodeId: config.NODE_ID,
  }),
);
async function stop() {
  clearInterval(timer);
  clearInterval(emailTimer);
  await new Promise<void>((resolve) => io.close(() => resolve()));
  await db.close();
}
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());

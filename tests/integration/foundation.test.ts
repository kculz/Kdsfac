import { ApiClient } from "../../packages/sync-client/src/api-client.js";
import {
  printJobSchema,
  sessionContextSchema,
} from "../../packages/contracts/src/index.js";
import { readFile } from "node:fs/promises";
import { services } from "../../apps/api/src/bootstrap/services.js";
import { createServer } from "node:http";
import { io as connect, type Socket } from "socket.io-client";
import { attachRealtime } from "../../apps/api/src/realtime/server.js";
import { randomUUID, randomBytes } from "node:crypto";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import request from "supertest";
import { Database } from "../../packages/database/src/index.js";
import { seed, seedIds } from "../../packages/database/src/seed.js";
import {
  hashPassword,
  hashToken,
} from "../../packages/database/src/password.js";
import { eventSchema } from "../../packages/contracts/src/index.js";
import { createApp } from "../../apps/api/src/http/app.js";
import { CommandService } from "../../apps/api/src/modules/synchronization/index.js";
import { publishOutbox } from "../../apps/api/src/workers/outbox.js";
import { deliverPendingEmails } from "../../apps/api/src/workers/email-outbox.js";
import { PlatformAdminIdentityService } from "../../apps/api/src/modules/platform-admin/identity.js";
import { totpAt } from "../../apps/api/src/modules/platform-admin/totp.js";
import type { Server } from "socket.io";
const url = process.env.TEST_DATABASE_URL;
if (!url)
  throw new Error(
    "TEST_DATABASE_URL must point to an empty disposable PostgreSQL database",
  );
if (!new URL(url).pathname.endsWith("_test"))
  throw new Error("Test database name must end in _test");
const db = new Database(url),
  password = "test-kitchen-password",
  platformMfaKey = randomBytes(32).toString("base64url");
const sentEmails: { to: string; subject: string; text: string }[] = [];
const { app, identity, emailService } = createApp(db, {
  nodeId: "cloud-local",
  role: "cloud",
  origin: "http://localhost:5173",
  platformMfaKey,
  environment: "test",
  emailService: {
    async send(message) {
      sentEmails.push(message);
    },
  },
});
const server = createServer(app),
  realtime = attachRealtime(server, identity, "http://localhost:5173");
let socketUrl = "";
const legacyDeviceId = randomUUID(),
  legacyOrderId = randomUUID(),
  legacyCookRoleId = randomUUID();
let access = "",
  refresh = "",
  deviceCredential = "";
const post = (path: string, body: unknown, key = randomUUID(), epoch = "1") =>
  request(app)
    .post(`/api/v1${path}`)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", key)
    .set("X-Authority-Epoch", epoch)
    .send(body);
const put = (path: string, body: unknown, key = randomUUID()) =>
  request(app)
    .put(`/api/v1${path}`)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", key)
    .set("X-Authority-Epoch", "1")
    .send(body);
const get = (path: string) =>
  request(app).get(`/api/v1${path}`).set("Authorization", `Bearer ${access}`);
const order = () => ({
  id: randomUUID(),
  type: "takeaway",
  paymentPolicy: "pay_at_counter",
  items: [
    {
      id: randomUUID(),
      menuItemId: seedIds.menu,
      quantity: 2,
      notes: "No onions",
    },
  ],
});
async function submitted() {
  const input = order();
  expect((await post("/orders", input)).status).toBe(201);
  expect(
    (await post(`/orders/${input.id}/submit`, { expectedVersion: 1 })).status,
  ).toBe(200);
  return input;
}
beforeAll(async () => {
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test server");
  socketUrl = `http://127.0.0.1:${address.port}`;
  // Exercise an actual upgrade from the original Phase 0 schema, retaining business records.
  await db.exec(
    await readFile(
      new URL(
        "../../packages/database/src/migrations/001-foundation.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.exec(
    "CREATE TABLE schema_migrations(name text PRIMARY KEY,applied_at timestamptz DEFAULT now()); INSERT INTO schema_migrations(name) VALUES ('001-foundation')",
  );
  await seed(db, password);
  await db.exec(
    "DELETE FROM role_permissions WHERE permission IN ('kitchen.start','kitchen.recall');DELETE FROM permissions WHERE code IN ('kitchen.start','kitchen.recall');INSERT INTO devices(id,tenant_id,outlet_id,name,credential_hash) VALUES (:device,:tenant,:outlet,'Existing display',:hash);INSERT INTO orders(id,tenant_id,outlet_id,order_number,order_type,status,payment_policy,total_minor,currency) VALUES (:order,:tenant,:outlet,:order,'takeaway','draft','pay_later',0,'USD')",
    {
      device: legacyDeviceId,
      order: legacyOrderId,
      tenant: seedIds.tenant,
      outlet: seedIds.outlet,
      hash: hashToken(randomBytes(32).toString("base64url")),
    },
  );
  await db.exec(
    "INSERT INTO roles(id,tenant_id,name) VALUES (:id,:tenant,'Existing cook');INSERT INTO role_permissions VALUES (:tenant,:id,'kitchen.bump')",
    { id: legacyCookRoleId, tenant: seedIds.tenant },
  );
  await expect(db.assertMigrationsCurrent()).rejects.toThrow(
    "Migrations pending",
  );
  expect((await request(app).get("/health/ready")).status).toBe(503);
  await db.migrate();
  await db.migrate();
  expect((await request(app).get("/health/ready")).status).toBe(200);
  await db.assertMigrationsCurrent();
  const upgraded = (
    await db.rows("SELECT permission FROM role_permissions WHERE role_id=:id", {
      id: seedIds.role,
    })
  ).map((r) => r.permission);
  expect(upgraded).toContain("kitchen.start");
  expect(upgraded).toContain("kitchen.recall");
  const cookPermissions = (
    await db.rows("SELECT permission FROM role_permissions WHERE role_id=:id", {
      id: legacyCookRoleId,
    })
  ).map((r) => r.permission);
  expect(cookPermissions).toContain("kitchen.start");
  expect(cookPermissions).not.toContain("kitchen.recall");
  await seed(db, password);
  const result = await request(app).post("/api/v1/auth/login").send({
    tenantId: seedIds.tenant,
    outletId: seedIds.outlet,
    email: "owner@kdsfac.local",
    password,
  });
  expect(result.status).toBe(200);
  access = result.body.accessToken;
  refresh = result.body.refreshToken;
});
afterAll(async () => {
  await new Promise<void>((resolve) => realtime.close(() => resolve()));
  await db.close();
});
describe("PostgreSQL foundation vertical slice", () => {
  it("upgrades existing data without recreating the initial schema", async () => {
    const [device] = await db.rows(
      "SELECT version,revoked_at FROM devices WHERE id=:id",
      { id: legacyDeviceId },
    );
    expect(device!.version).toBe(1);
    expect(device!.revoked_at).toBeNull();
    expect((await get(`/orders/${legacyOrderId}`)).body.status).toBe("draft");
    expect(
      (await db.rows("SELECT name FROM schema_migrations ORDER BY name")).map(
        (row) => row.name,
      ),
    ).toEqual([
      "001-foundation",
      "002-kitchen-device-controls",
      "003-outlet-operations",
      "004-platform-administrators",
      "005-station-printing",
      "006-desktop-activation",
      "007-manager-outlet-access",
      "008-tenant-registration-status",
      "009-manager-login-and-tenant-contact",
    ]);
    const permissions = (await get("/me")).body.permissions;
    expect(permissions).toContain("kitchen.start");
    expect(permissions).toContain("kitchen.recall");
    expect(permissions).toContain("printing.manage");
  });

  it("installs the complete migration manifest into a fresh schema", async () => {
    const schema = "migration_" + randomUUID().replaceAll("-", "");
    await db.exec(`CREATE SCHEMA ${schema}`);
    const isolatedUrl = new URL(url!);
    isolatedUrl.searchParams.set("options", `-c search_path=${schema}`);
    const isolated = new Database(isolatedUrl.toString());
    try {
      const [initialScope] = await isolated.rows(
        "SELECT current_schema() AS name",
      );
      expect(initialScope!.name).toBe(schema);
      await isolated.migrate();
      await isolated.migrate();
      await isolated.assertMigrationsCurrent();
      const [current] = await isolated.rows("SELECT current_schema() AS name");
      expect(current!.name).toBe(schema);
      expect(
        (
          await isolated.rows(
            "SELECT name FROM schema_migrations ORDER BY name",
          )
        ).map((row) => row.name),
      ).toEqual([
        "001-foundation",
        "002-kitchen-device-controls",
        "003-outlet-operations",
        "004-platform-administrators",
        "005-station-printing",
        "006-desktop-activation",
        "007-manager-outlet-access",
        "008-tenant-registration-status",
        "009-manager-login-and-tenant-contact",
      ]);
      await seed(isolated, password);
      expect(await isolated.rows("SELECT id FROM menu_items")).toHaveLength(1);
    } finally {
      await isolated.close();
      await db.exec(`DROP SCHEMA ${schema} CASCADE`);
    }
  });
  it("authenticates Manager users by email and restricts outlet selection to their memberships", async () => {
    const additionalOutletId = randomUUID();
    await db.exec(
      "INSERT INTO outlets(id,tenant_id,name) VALUES (:outlet,:tenant,'Second outlet');INSERT INTO outlet_authorities(tenant_id,outlet_id,authority_node_id,authority_epoch,mode) VALUES (:tenant,:outlet,'cloud-local',1,'cloud_primary');INSERT INTO user_outlet_roles(tenant_id,outlet_id,user_id,role_id) SELECT tenant_id,:outlet,user_id,role_id FROM user_outlet_roles WHERE tenant_id=:tenant AND outlet_id=:seedOutlet AND user_id=:user",
      {
        outlet: additionalOutletId,
        tenant: seedIds.tenant,
        seedOutlet: seedIds.outlet,
        user: seedIds.user,
      },
    );
    const login = await request(app)
      .post("/api/v1/manager/auth/login")
      .send({ email: "OWNER@KDSFAC.LOCAL", password });
    expect(login.status).toBe(200);
    expect(login.body.selectionRequired).toBe(true);
    expect(login.body.workspaces).toHaveLength(2);
    const selected = login.body.workspaces.find(
      (workspace: { outletId: string }) =>
        workspace.outletId === additionalOutletId,
    );
    expect(selected).toMatchObject({
      tenantId: seedIds.tenant,
      tenantName: "Demo Kitchen",
      outletId: additionalOutletId,
      outletName: "Second outlet",
    });

    const invalidSelection = await request(app)
      .post("/api/v1/manager/auth/select-workspace")
      .send({
        challengeToken: selected.challengeToken,
        tenantId: seedIds.tenant,
        outletId: randomUUID(),
      });
    expect(invalidSelection.status).toBe(401);
    const selectedSession = await request(app)
      .post("/api/v1/manager/auth/select-workspace")
      .send({
        challengeToken: selected.challengeToken,
        tenantId: selected.tenantId,
        outletId: selected.outletId,
      });
    expect(selectedSession.status).toBe(200);
    const selectedContext = await request(app)
      .get("/api/v1/context")
      .set("Authorization", `Bearer ${selectedSession.body.accessToken}`);
    expect(selectedContext.body.outlet).toEqual({
      id: additionalOutletId,
      name: "Second outlet",
    });
    const replay = await request(app)
      .post("/api/v1/manager/auth/select-workspace")
      .send({
        challengeToken: selected.challengeToken,
        tenantId: selected.tenantId,
        outletId: selected.outletId,
      });
    expect(replay.status).toBe(401);
  });
  it("queues station prints on submit and requires explicit reprints after uncertain delivery", async () => {
    const credential = randomBytes(32).toString("base64url"),
      enrolled = await post("/devices/enroll", {
        name: "Grill print agent",
        credential,
        stationIds: [seedIds.station],
      });
    expect(enrolled.status).toBe(201);
    const notRegistered = await put(`/stations/${seedIds.station}/printer`, {
      agentDeviceId: enrolled.body.id,
      printerName: "Kitchen Receipt Printer",
      transport: "network",
      enabled: true,
    });
    expect(notRegistered.status).toBe(403);
    const registered = await request(app)
      .post("/api/v1/printer/agent/register")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential)
      .set("Idempotency-Key", randomUUID())
      .set("X-Authority-Epoch", "1")
      .send({});
    expect(registered.status).toBe(200);
    const configured = await put(`/stations/${seedIds.station}/printer`, {
      agentDeviceId: enrolled.body.id,
      printerName: "Kitchen Receipt Printer",
      transport: "network",
      enabled: true,
    });
    expect(configured.status).toBe(200);
    expect(
      (await get("/devices")).body.find(
        (device: { id: string }) => device.id === enrolled.body.id,
      ).printAgent,
    ).toBe(true);
    const input = await submitted(),
      [ticket] = await db.rows(
        "SELECT id FROM kitchen_tickets WHERE order_id=:order",
        { order: input.id },
      );
    expect(ticket).toBeDefined();
    const jobs = await request(app)
      .get("/api/v1/printer/jobs")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential);
    expect(jobs.status).toBe(200);
    const [claimed] = printJobSchema.array().parse(jobs.body);
    expect(claimed!.ticket.items[0]!.notes).toBe("No onions");
    const noDuplicate = await request(app)
      .get("/api/v1/printer/jobs")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential);
    expect(noDuplicate.body).toEqual([]);
    await db.exec(
      "UPDATE kitchen_print_jobs SET claim_until=now()-interval '1 second' WHERE id=:id",
      { id: claimed!.id },
    );
    const afterAgentLoss = await request(app)
      .get("/api/v1/printer/jobs")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential);
    expect(afterAgentLoss.body).toEqual([]);
    expect((await get("/station-printers")).body[0].lastJobStatus).toBe(
      "uncertain",
    );
    const rejectedOldAck = await request(app)
      .post(`/api/v1/printer/jobs/${claimed!.id}/complete`)
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential)
      .send({ status: "printed" });
    expect(rejectedOldAck.status).toBe(409);
    const reprint = await post(`/kitchen/tickets/${ticket!.id}/reprint`, {});
    expect(reprint.status).toBe(202);
    const reprintClaim = await request(app)
      .get("/api/v1/printer/jobs")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential);
    const [reprinted] = printJobSchema.array().parse(reprintClaim.body);
    expect(reprinted!.id).not.toBe(claimed!.id);
    expect(reprinted!.ticket.ticketId).toBe(ticket!.id);
    const acknowledged = await request(app)
      .post(`/api/v1/printer/jobs/${reprinted!.id}/complete`)
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential)
      .send({ status: "printed" });
    expect(acknowledged.status).toBe(200);
    expect((await get("/station-printers")).body[0].lastJobStatus).toBe(
      "printed",
    );
    expect(
      await db.rows(
        "SELECT id FROM audit_logs WHERE aggregate_id=:job AND action='printer.job_completed'",
        { job: reprinted!.id },
      ),
    ).toHaveLength(1);
  });
  it("binds desktop activation keys to an outlet and locks the device at expiry", async () => {
    const key = randomBytes(32).toString("base64url"),
      commandId = randomUUID(),
      expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      created = await post(
        "/devices/activation-keys",
        {
          name: "Activated Grill desktop",
          stationIds: [seedIds.station],
          expiresAt,
          key,
        },
        commandId,
      );
    expect(created.status).toBe(201);
    const storedCommand = await db.rows(
      "SELECT fingerprint,result_json FROM client_operations WHERE id=:id",
      { id: commandId },
    );
    expect(JSON.stringify(storedCommand)).not.toContain(key);
    const activated = await request(app)
      .post("/api/v1/devices/activate")
      .send({ key });
    expect(activated.status).toBe(200);
    expect(activated.body).toMatchObject({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      displayName: "Activated Grill desktop",
    });
    const again = await request(app)
      .post("/api/v1/devices/activate")
      .send({ key });
    expect(again.body.deviceId).toBe(activated.body.deviceId);
    const context = await request(app)
      .get("/api/v1/context")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", key);
    expect(context.status).toBe(200);
    expect(context.body.principal).toMatchObject({
      deviceId: activated.body.deviceId,
      stationIds: [seedIds.station],
      activationExpiresAt: expiresAt,
    });
    await db.exec(
      "UPDATE devices SET activation_expires_at=now()-interval '1 second' WHERE id=:id;UPDATE device_activations SET expires_at=now()-interval '1 second' WHERE id=:activation",
      { id: activated.body.deviceId, activation: created.body.id },
    );
    const locked = await request(app)
      .get("/api/v1/context")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", key);
    expect(locked.status).toBe(403);
    expect(locked.body.error.code).toBe("ACTIVATION_EXPIRED");
    const expiredKey = await request(app)
      .post("/api/v1/devices/activate")
      .send({ key });
    expect(expiredKey.status).toBe(403);
    expect(expiredKey.body.error.code).toBe("ACTIVATION_EXPIRED");

    const renewedKey = randomBytes(32).toString("base64url"),
      renewedExpiresAt = new Date(
        Date.now() + 2 * 60 * 60 * 1000,
      ).toISOString(),
      renewed = await post(
        "/devices/activation-keys",
        {
          name: "Activated Grill desktop",
          stationIds: [seedIds.station],
          expiresAt: renewedExpiresAt,
          key: renewedKey,
          deviceId: activated.body.deviceId,
          expectedVersion: 1,
        },
        randomUUID(),
      );
    expect(renewed.status).toBe(201);
    const reactivated = await request(app)
      .post("/api/v1/devices/activate")
      .send({ key: renewedKey });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.deviceId).toBe(activated.body.deviceId);
    const renewedContext = await request(app)
      .get("/api/v1/context")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", renewedKey);
    expect(renewedContext.status).toBe(200);
    expect(renewedContext.body.principal.activationExpiresAt).toBe(
      renewedExpiresAt,
    );
    const invalidatedKey = await request(app)
      .post("/api/v1/devices/activate")
      .send({ key });
    expect(invalidatedKey.status).toBe(403);
    expect(invalidatedKey.body.error.code).toBe("ACTIVATION_EXPIRED");
  });
  it("isolates platform administrators and requires non-replayed MFA codes", async () => {
    const rootPassword = "platform-admin-test-password",
      admin = await new PlatformAdminIdentityService(
        db,
        platformMfaKey,
      ).bootstrap("ROOT@KDSFAC.TEST", rootPassword),
      code = totpAt(admin.totpSecret, Math.floor(Date.now() / 30_000) * 30);
    const challenge = await request(app)
      .post("/api/v1/platform/auth/login")
      .send({ email: admin.email, password: rootPassword });
    expect(challenge.status).toBe(200);
    expect(challenge.body.accessToken).toBeUndefined();
    const emailChallenge = await request(app)
      .post("/api/v1/platform/auth/email-otp")
      .send({ challengeToken: challenge.body.challengeToken });
    expect(emailChallenge.status).toBe(200);
    const emailCode = sentEmails.at(-1)!.text.match(/\b\d{6}\b/)![0]!;
    const emailLogin = await request(app)
      .post("/api/v1/platform/auth/verify")
      .send({
        challengeToken: challenge.body.challengeToken,
        method: "email",
        code: emailCode,
      });
    expect(emailLogin.status).toBe(200);
    const emailReplay = await request(app)
      .post("/api/v1/platform/auth/verify")
      .send({
        challengeToken: challenge.body.challengeToken,
        method: "email",
        code: emailCode,
      });
    expect(emailReplay.status).toBe(401);

    const totpChallenge = await request(app)
      .post("/api/v1/platform/auth/login")
      .send({ email: admin.email, password: rootPassword });
    expect(totpChallenge.status).toBe(200);
    const login = await request(app).post("/api/v1/platform/auth/verify").send({
      challengeToken: totpChallenge.body.challengeToken,
      method: "authenticator",
      code,
    });
    expect(login.status).toBe(200);
    const adminAccess = login.body.accessToken as string;
    expect(login.body.admin.email).toBe("root@kdsfac.test");
    const [storedAdmin] = await db.rows(
      "SELECT totp_secret_ciphertext FROM platform_admins WHERE id=:id",
      { id: admin.id },
    );
    expect(storedAdmin!.totp_secret_ciphertext).not.toContain(admin.totpSecret);
    expect(
      (
        await request(app)
          .get("/api/v1/orders")
          .set("Authorization", `Bearer ${adminAccess}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .get("/api/v1/platform/tenants")
          .set("Authorization", `Bearer ${access}`)
      ).status,
    ).toBe(401);
    const tenants = await request(app)
      .get("/api/v1/platform/tenants")
      .set("Authorization", `Bearer ${adminAccess}`);
    expect(tenants.status).toBe(200);
    expect(
      tenants.body.some(
        (tenant: { id: string }) => tenant.id === seedIds.tenant,
      ),
    ).toBe(true);
    const created = await request(app)
      .post("/api/v1/platform/tenants")
      .set("Authorization", `Bearer ${adminAccess}`)
      .send({
        tenantName: "Platform Created Kitchen",
        outletName: "Main",
        ownerEmail: "owner@platform-created.test",
        ownerPassword: "created-owner-password",
      });
    expect(created.status).toBe(201);
    const ownerLogin = await request(app).post("/api/v1/auth/login").send({
      tenantId: created.body.tenant.id,
      outletId: created.body.outlet.id,
      email: created.body.owner.email,
      password: "created-owner-password",
    });
    expect(ownerLogin.status).toBe(200);
    const ownerContext = await request(app)
      .get("/api/v1/context")
      .set("Authorization", `Bearer ${ownerLogin.body.accessToken}`);
    expect(ownerContext.status).toBe(200);
    expect(ownerContext.body.principal.permissions).toContain("routing.manage");
    const [storedOwner] = await db.rows(
      "SELECT password_hash FROM users WHERE id=:id",
      { id: created.body.owner.id },
    );
    expect(storedOwner!.password_hash).not.toContain("created-owner-password");
    const audit = await db.rows(
      "SELECT payload FROM platform_admin_audit_logs WHERE action='tenant.created' ORDER BY created_at DESC LIMIT 1",
    );
    expect(JSON.stringify(audit)).not.toContain("created-owner-password");

    const registration = await request(app)
      .post("/api/v1/public/tenant-registrations")
      .send({
        tenantName: "Public Registration Kitchen",
        outletName: "First outlet",
        ownerEmail: "registration-owner@kdsfac.test",
        ownerPassword: "pending-owner-password",
        country: "Zimbabwe",
        region: "Harare",
        phone: "+263771234567",
      });
    expect(registration.status).toBe(201);
    expect(registration.body.status).toBe("pending_payment");
    expect(registration.body.tenant).toMatchObject({
      country: "Zimbabwe",
      region: "Harare",
      phone: "+263771234567",
    });
    const [registeredTenant] = await db.rows(
      "SELECT country,region,phone FROM tenants WHERE id=:tenant",
      { tenant: registration.body.tenant.id },
    );
    expect(registeredTenant).toMatchObject({
      country: "Zimbabwe",
      region: "Harare",
      phone: "+263771234567",
    });
    const queuedNotifications = await db.rows(
      "SELECT recipient,subject FROM platform_email_outbox WHERE recipient IN (:owner,:admin)",
      {
        owner: registration.body.owner.email,
        admin: admin.email,
      },
    );
    expect(queuedNotifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          recipient: registration.body.owner.email,
          subject: "KDSFAC registration received",
        }),
        expect.objectContaining({
          recipient: admin.email,
          subject: "New KDSFAC tenant registration",
        }),
      ]),
    );
    const sentBeforeRegistrationNotices = sentEmails.length;
    await deliverPendingEmails(db, emailService);
    expect(
      sentEmails.slice(sentBeforeRegistrationNotices).map((message) => ({
        to: message.to,
        subject: message.subject,
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          to: registration.body.owner.email,
          subject: "KDSFAC registration received",
        },
        {
          to: admin.email,
          subject: "New KDSFAC tenant registration",
        },
      ]),
    );
    const pendingLogin = await request(app).post("/api/v1/auth/login").send({
      tenantId: registration.body.tenant.id,
      outletId: registration.body.outlet.id,
      email: registration.body.owner.email,
      password: "pending-owner-password",
    });
    expect(pendingLogin.status).toBe(401);
    const activation = await request(app)
      .post(`/api/v1/platform/tenants/${registration.body.tenant.id}/activate`)
      .set("Authorization", `Bearer ${adminAccess}`);
    expect(activation.status).toBe(200);
    expect(activation.body.status).toBe("active");
    const activatedLogin = await request(app).post("/api/v1/auth/login").send({
      tenantId: registration.body.tenant.id,
      outletId: registration.body.outlet.id,
      email: registration.body.owner.email,
      password: "pending-owner-password",
    });
    expect(activatedLogin.status).toBe(200);
    const managerLogin = await request(app)
      .post("/api/v1/manager/auth/login")
      .send({
        email: registration.body.owner.email,
        password: "pending-owner-password",
      });
    expect(managerLogin.status).toBe(200);
    expect(managerLogin.body.accessToken).toBeTruthy();

    const replayChallenge = await request(app)
      .post("/api/v1/platform/auth/login")
      .send({ email: admin.email, password: rootPassword });
    const replay = await request(app)
      .post("/api/v1/platform/auth/verify")
      .send({
        challengeToken: replayChallenge.body.challengeToken,
        method: "authenticator",
        code,
      });
    expect(replay.status).toBe(401);

    const rotated = await request(app)
      .post("/api/v1/platform/auth/refresh")
      .send({ refreshToken: login.body.refreshToken });
    expect(rotated.status).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/platform/tenants")
          .set("Authorization", `Bearer ${adminAccess}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .get("/api/v1/platform/tenants")
          .set("Authorization", `Bearer ${rotated.body.accessToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post("/api/v1/platform/auth/logout")
          .set("Authorization", `Bearer ${rotated.body.accessToken}`)
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .get("/api/v1/platform/tenants")
          .set("Authorization", `Bearer ${rotated.body.accessToken}`)
      ).status,
    ).toBe(401);
  });

  it("enrolls a manager-approved station device without persisting plaintext credentials", async () => {
    deviceCredential = randomBytes(32).toString("base64url");
    const r = await post("/devices/enroll", {
      name: "Grill display",
      credential: deviceCredential,
      stationIds: [seedIds.station],
    });
    expect(r.status).toBe(201);
    expect(r.body.credential).toBeUndefined();
    const [row] = await db.rows(
      "SELECT credential_hash FROM devices WHERE id=:id",
      { id: r.body.id },
    );
    expect(row!.credential_hash).toBe(hashToken(deviceCredential));
    const receipts = await db.rows("SELECT result_json FROM client_operations");
    expect(JSON.stringify(receipts)).not.toContain(deviceCredential);
  });
  it("calculates prices on the server; concurrent retries commit exactly once", async () => {
    const input = order(),
      key = randomUUID();
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => post("/orders", input, key)),
    );
    expect(responses.every((r) => r.status === 201)).toBe(true);
    expect(responses[0]!.body.totalMinor).toBe(1700);
    for (const r of responses) expect(r.body).toEqual(responses[0]!.body);
    const rows = await db.rows("SELECT id FROM orders WHERE id=:id", {
      id: input.id,
    });
    expect(rows).toHaveLength(1);
    const events = await db.rows(
      "SELECT event_id FROM entity_changes WHERE event_json->>'aggregateId'=:id",
      { id: input.id },
    );
    expect(events).toHaveLength(1);
    expect(
      (await post("/orders", { ...input, type: "delivery" }, key)).status,
    ).toBe(409);
    expect((await post("/orders", { ...order(), totalMinor: 1 })).status).toBe(
      400,
    );
  });
  it("routes tickets, rejects stale bumps and preserves payment independence", async () => {
    const input = await submitted();
    const tickets = await get("/kitchen/tickets");
    const item = tickets.body.find((t: any) => t.orderId === input.id);
    expect(item.status).toBe("queued");
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, () =>
        post(`/kitchen/items/${item.itemId}/bump`, { expectedVersion: 1 }),
      ),
    );
    expect(outcomes.filter((r) => r.status === 200)).toHaveLength(1);
    expect(outcomes.filter((r) => r.status === 409)).toHaveLength(9);
    const current = await get(`/orders/${input.id}`);
    expect(current.body.status).toBe("ready");
    expect(current.body.paymentStatus).toBe("unpaid");
  });
  it("recovers missed notifications with identical cursors on two displays", async () => {
    const a = await get("/sync/pull?cursor=0&limit=500"),
      b = await get("/sync/pull?cursor=0&limit=500");
    expect(a.body).toEqual(b.body);
    for (const change of a.body.changes)
      expect(eventSchema.safeParse(change.event).success).toBe(true);
    const saved = a.body.cursor;
    await submitted();
    const recovered = await get(`/sync/pull?cursor=${saved}`);
    expect(recovered.body.changes.length).toBeGreaterThan(0);
    const again = await get(`/sync/pull?cursor=${saved}`);
    expect(again.body).toEqual(recovered.body);
    const none = await get(`/sync/pull?cursor=${recovered.body.cursor}`);
    expect(none.body.changes).toHaveLength(0);
  });
  it("rolls back state, event, audit and receipt together on a crash before commit", async () => {
    const commands = new CommandService(db, "cloud-local", "cloud"),
      id = randomUUID(),
      key = randomUUID();
    await expect(
      commands.run(
        {
          tenantId: seedIds.tenant,
          outletId: seedIds.outlet,
          actorId: seedIds.user,
          permissions: [],
        },
        key,
        1,
        "fault",
        {},
        randomUUID(),
        async (ctx) => {
          await commands.event(ctx, "test.rollback", id, 1, {});
          throw new Error("crash");
        },
      ),
    ).rejects.toThrow("crash");
    expect(
      await db.rows("SELECT id FROM client_operations WHERE id=:key", { key }),
    ).toHaveLength(0);
    expect(
      await db.rows("SELECT id FROM audit_logs WHERE aggregate_id=:id", { id }),
    ).toHaveLength(0);
    expect(
      await db.rows(
        "SELECT event_id FROM entity_changes WHERE event_json->>'aggregateId'=:id",
        { id },
      ),
    ).toHaveLength(0);
  });
  it("replays a committed receipt after the original HTTP response was lost", async () => {
    const input = order(),
      key = randomUUID();
    await post("/orders", input, key);
    const recovered = await post("/orders", input, key);
    expect(recovered.status).toBe(201);
    expect(recovered.body.id).toBe(input.id);
  });
  it("publishes committed outbox hints; failed publication leaves events pending", async () => {
    const pending = await db.rows(
      "SELECT id FROM outbox_events WHERE published_at IS NULL",
    );
    expect(pending.length).toBeGreaterThan(0);
    const bad = {
      in: () => ({ disconnectSockets: () => {} }),
      to: () => ({
        emit: () => {
          throw new Error("Socket crash");
        },
      }),
    } as unknown as Server;
    await expect(publishOutbox(db, bad)).rejects.toThrow("Socket crash");
    expect(
      (await db.rows("SELECT id FROM outbox_events WHERE published_at IS NULL"))
        .length,
    ).toBe(pending.length);
    const hints: unknown[] = [];
    const io = {
      in: () => ({ disconnectSockets: () => {} }),
      to: () => ({
        emit: (_name: string, payload: unknown) => {
          hints.push(payload);
        },
      }),
    } as unknown as Server;
    expect(await publishOutbox(db, io)).toBe(pending.length);
    expect(hints.length).toBe(pending.length);
  });
  it("rejects old authority epochs without creating an order", async () => {
    const input = order();
    const r = await post("/orders", input, randomUUID(), "2");
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("OUTLET_AUTHORITY_CHANGED");
    expect(
      await db.rows("SELECT id FROM orders WHERE id=:id", { id: input.id }),
    ).toHaveLength(0);
  });
  it("enforces tenant and station boundaries at the database and API", async () => {
    const tenant = randomUUID(),
      outlet = randomUUID(),
      station = randomUUID();
    await db.exec(
      "INSERT INTO tenants VALUES (:tenant,'Other tenant',now());INSERT INTO outlets(id,tenant_id,name) VALUES (:outlet,:tenant,'Other outlet');INSERT INTO stations VALUES (:station,:tenant,:outlet,'Other station')",
      { tenant, outlet, station },
    );
    expect(
      (
        await post("/devices/enroll", {
          name: "Forged",
          credential: randomBytes(32).toString("base64url"),
          stationIds: [station],
        })
      ).status,
    ).toBe(403);
    await expect(
      db.exec("INSERT INTO stations VALUES (:id,:tenant,:outlet,'Invalid')", {
        id: randomUUID(),
        tenant: seedIds.tenant,
        outlet,
      }),
    ).rejects.toThrow();
    const forged = await request(app).post("/api/v1/auth/login").send({
      tenantId: tenant,
      outletId: seedIds.outlet,
      email: "owner@kdsfac.local",
      password,
    });
    expect(forged.status).toBe(401);
    const cook = randomUUID(),
      role = randomUUID();
    await db.exec(
      `INSERT INTO users VALUES (:cook,:tenant,'cook@kdsfac.local',:password);INSERT INTO roles VALUES (:role,:tenant,'Cook');INSERT INTO role_permissions VALUES (:tenant,:role,'kitchen.read'),(:tenant,:role,'kitchen.bump');INSERT INTO user_outlet_roles VALUES (:tenant,:outlet,:cook,:role)`,
      {
        cook,
        role,
        tenant: seedIds.tenant,
        outlet: seedIds.outlet,
        password: hashPassword(password),
      },
    );
    const login = await request(app).post("/api/v1/auth/login").send({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      email: "cook@kdsfac.local",
      password,
    });
    const restricted = await request(app)
      .get("/api/v1/sync/pull")
      .set("Authorization", `Bearer ${login.body.accessToken}`);
    expect(restricted.status).toBe(403);
    const noDevice = await request(app)
      .get("/api/v1/kitchen/tickets")
      .set("Authorization", `Bearer ${login.body.accessToken}`);
    expect(noDevice.status).toBe(403);
    const assigned = await request(app)
      .get("/api/v1/kitchen/tickets")
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .set("X-Device-Token", deviceCredential);
    expect(assigned.status).toBe(200);
    expect(
      assigned.body.every((t: any) => t.stationId === seedIds.station),
    ).toBe(true);
  });
  it("creates an outlet with authority and scoped owner membership", async () => {
    const r = await post("/outlets", { name: "Second outlet" });
    expect(r.status).toBe(201);
    expect(
      await db.rows("SELECT * FROM outlet_authorities WHERE outlet_id=:id", {
        id: r.body.id,
      }),
    ).toHaveLength(1);
  });

  it("authenticates two live displays and recovers the disconnected display from its saved cursor", async () => {
    const a = connect(socketUrl, {
        auth: { token: access },
        autoConnect: false,
        reconnection: false,
      }),
      b = connect(socketUrl, {
        auth: { token: access },
        autoConnect: false,
        reconnection: false,
      });
    const connected = (socket: Socket) =>
      new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", reject);
        socket.connect();
      });
    const hint = (socket: Socket) =>
      new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Missing outbox hint")),
          3000,
        );
        socket.once("changes.available", (data) => {
          clearTimeout(timer);
          resolve(data);
        });
      });
    try {
      await Promise.all([connected(a), connected(b)]);
      const saved = (await get("/sync/pull?limit=500")).body.cursor;
      await submitted();
      const ah = hint(a),
        bh = hint(b);
      await publishOutbox(db, realtime);
      expect(await ah).toEqual({ outletId: seedIds.outlet });
      expect(await bh).toEqual({ outletId: seedIds.outlet });
      b.disconnect();
      await submitted();
      const nextHint = hint(a);
      await publishOutbox(db, realtime);
      await nextHint;
      await connected(b);
      const recovered = await get(`/sync/pull?cursor=${saved}`);
      expect(
        recovered.body.changes.filter(
          (c: any) => c.event.type === "order.submitted",
        ),
      ).toHaveLength(2);
    } finally {
      a.disconnect();
      b.disconnect();
    }
  });
  it("persists and replays rejected version conflicts without duplicate audit rows", async () => {
    const input = await submitted(),
      key = randomUUID();
    const first = await post(
      `/orders/${input.id}/submit`,
      { expectedVersion: 1 },
      key,
    );
    expect(first.status).toBe(409);
    const second = await post(
      `/orders/${input.id}/submit`,
      { expectedVersion: 1 },
      key,
    );
    expect(second.body.error.code).toBe(first.body.error.code);
    const receipts = await db.rows(
      "SELECT result_json FROM client_operations WHERE id=:key",
      { key },
    );
    expect(receipts[0]!.result_json.__rejected).toBe(true);
    expect(
      await db.rows("SELECT id FROM audit_logs WHERE aggregate_id=:key", {
        key,
      }),
    ).toHaveLength(1);
  });

  it("starts preparation, bumps, recalls and reworks without changing payment or prices", async () => {
    const input = await submitted();
    const find = async () =>
      (await get("/kitchen/tickets")).body.find(
        (t: any) => t.orderId === input.id,
      );
    let ticket = await find();
    expect(ticket.startedAt).toBeNull();
    const key = randomUUID();
    const started = await post(
      `/kitchen/items/${ticket.itemId}/start`,
      { expectedVersion: 1 },
      key,
    );
    expect(started.status).toBe(200);
    expect(started.body.status).toBe("preparing");
    const repeated = await post(
      `/kitchen/items/${ticket.itemId}/start`,
      { expectedVersion: 1 },
      key,
    );
    expect(repeated.body).toEqual(started.body);
    ticket = await find();
    expect(ticket.startedAt).toMatch(/Z$/);
    const firstStart = ticket.startedAt;
    expect((await get(`/orders/${input.id}`)).body.status).toBe("preparing");
    expect(
      (
        await post(`/kitchen/items/${ticket.itemId}/bump`, {
          expectedVersion: 2,
        })
      ).status,
    ).toBe(200);
    expect((await get(`/orders/${input.id}`)).body.status).toBe("ready");
    const recalled = await post(`/kitchen/items/${ticket.itemId}/recall`, {
      expectedVersion: 3,
    });
    expect(recalled.body.status).toBe("recalled");
    ticket = await find();
    expect(ticket.bumpedAt).toBeNull();
    expect(ticket.recalledAt).toMatch(/Z$/);
    expect((await get(`/orders/${input.id}`)).body.status).toBe("preparing");
    expect(
      (
        await post(`/kitchen/items/${ticket.itemId}/start`, {
          expectedVersion: 4,
        })
      ).status,
    ).toBe(200);
    ticket = await find();
    expect(ticket.startedAt).toBe(firstStart);
    expect(
      (
        await post(`/kitchen/items/${ticket.itemId}/bump`, {
          expectedVersion: 5,
        })
      ).status,
    ).toBe(200);
    const final = (await get(`/orders/${input.id}`)).body;
    expect(final.status).toBe("ready");
    expect(final.paymentStatus).toBe("unpaid");
    expect(final.totalMinor).toBe(1700);
    const events = await db.rows(
      "SELECT event_json->>'type' AS type FROM entity_changes WHERE event_json->>'aggregateId'=:id ORDER BY sequence",
      { id: ticket.itemId },
    );
    expect(events.map((e) => e.type)).toEqual([
      "ticket.item_started",
      "ticket.item_bumped",
      "ticket.item_recalled",
      "ticket.item_started",
      "ticket.item_bumped",
    ]);
  });
  it("rejects illegal recall and stale competing starts without duplicate events", async () => {
    const input = await submitted();
    const ticket = (await get("/kitchen/tickets")).body.find(
      (t: any) => t.orderId === input.id,
    );
    const illegal = await post(`/kitchen/items/${ticket.itemId}/recall`, {
      expectedVersion: 1,
    });
    expect(illegal.status).toBe(409);
    expect(illegal.body.error.code).toBe("INVALID_TRANSITION");
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () =>
        post(`/kitchen/items/${ticket.itemId}/start`, { expectedVersion: 1 }),
      ),
    );
    expect(outcomes.filter((r) => r.status === 200)).toHaveLength(1);
    expect(outcomes.filter((r) => r.status === 409)).toHaveLength(7);
    expect(
      await db.rows(
        "SELECT event_id FROM entity_changes WHERE event_json->>'aggregateId'=:id AND event_json->>'type'='ticket.item_started'",
        { id: ticket.itemId },
      ),
    ).toHaveLength(1);
    expect(
      await db.rows(
        "SELECT event_id FROM entity_changes WHERE event_json->>'aggregateId'=:id AND event_json->>'type'='ticket.item_recalled'",
        { id: ticket.itemId },
      ),
    ).toHaveLength(0);
  });
  it("does not change tickets or emit success events for terminal orders", async () => {
    for (const status of ["cancelled", "completed"]) {
      const input = await submitted();
      const ticket = (await get("/kitchen/tickets")).body.find(
        (t: any) => t.orderId === input.id,
      );
      await db.exec("UPDATE orders SET status=:status WHERE id=:id", {
        status,
        id: input.id,
      });
      const result = await post(`/kitchen/items/${ticket.itemId}/start`, {
        expectedVersion: 1,
      });
      expect(result.status).toBe(409);
      const [stored] = await db.rows(
        "SELECT status,version FROM kitchen_ticket_items WHERE id=:id",
        { id: ticket.itemId },
      );
      expect(stored!.status).toBe("queued");
      expect(stored!.version).toBe(1);
      expect(
        await db.rows(
          "SELECT event_id FROM entity_changes WHERE event_json->>'aggregateId'=:id",
          { id: ticket.itemId },
        ),
      ).toHaveLength(0);
    }
  });
  it("requires explicit recall permission and manager permission for device controls", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      email: "cook@kdsfac.local",
      password,
    });
    expect(login.status).toBe(200);
    const input = await submitted();
    const ticket = (await get("/kitchen/tickets")).body.find(
      (t: any) => t.orderId === input.id,
    );
    await post(`/kitchen/items/${ticket.itemId}/bump`, { expectedVersion: 1 });
    const limited = (path: string, body: unknown) =>
      request(app)
        .post(`/api/v1${path}`)
        .set("Authorization", `Bearer ${login.body.accessToken}`)
        .set("X-Device-Token", deviceCredential)
        .set("Idempotency-Key", randomUUID())
        .set("X-Authority-Epoch", "1")
        .send(body);
    expect(
      (
        await limited(`/kitchen/items/${ticket.itemId}/recall`, {
          expectedVersion: 2,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await limited(`/devices/${legacyDeviceId}/revoke`, {
          expectedVersion: 1,
          reason: "Forbidden",
        })
      ).status,
    ).toBe(403);
  });
  it("validates and versions display assignments atomically, including foreign stations", async () => {
    const credential = randomBytes(32).toString("base64url");
    const enrolled = await post("/devices/enroll", {
      name: "Reassignable display",
      credential,
      stationIds: [seedIds.station],
    });
    const id = enrolled.body.id;
    const station = randomUUID();
    await db.exec("INSERT INTO stations VALUES (:id,:tenant,:outlet,'Pass')", {
      id: station,
      tenant: seedIds.tenant,
      outlet: seedIds.outlet,
    });
    const patch = (body: unknown, key = randomUUID()) =>
      request(app)
        .patch(`/api/v1/devices/${id}/assignments`)
        .set("Authorization", `Bearer ${access}`)
        .set("Idempotency-Key", key)
        .set("X-Authority-Epoch", "1")
        .send(body);
    expect((await patch({ expectedVersion: 1, stationIds: [] })).status).toBe(
      400,
    );
    expect(
      (await patch({ expectedVersion: 1, stationIds: [station, station] }))
        .status,
    ).toBe(400);
    const foreignTenant = randomUUID(),
      foreignOutlet = randomUUID(),
      foreignStation = randomUUID();
    await db.exec(
      "INSERT INTO tenants VALUES (:tenant,'Foreign',now());INSERT INTO outlets(id,tenant_id,name) VALUES (:outlet,:tenant,'Foreign');INSERT INTO stations VALUES (:station,:tenant,:outlet,'Foreign')",
      { tenant: foreignTenant, outlet: foreignOutlet, station: foreignStation },
    );
    expect(
      (
        await patch({
          expectedVersion: 1,
          stationIds: [station, foreignStation],
        })
      ).status,
    ).toBe(403);
    let listed = (await get("/devices")).body.find((d: any) => d.id === id);
    expect(listed.stationIds).toEqual([seedIds.station]);
    expect(listed.version).toBe(1);
    const key = randomUUID(),
      changed = await patch({ expectedVersion: 1, stationIds: [station] }, key);
    expect(changed.status).toBe(200);
    expect(
      (await patch({ expectedVersion: 1, stationIds: [station] }, key)).body,
    ).toEqual(changed.body);
    expect(
      (await patch({ expectedVersion: 1, stationIds: [seedIds.station] }))
        .status,
    ).toBe(409);
    listed = (await get("/devices")).body.find((d: any) => d.id === id);
    expect(listed.version).toBe(2);
    expect(listed.stationIds).toEqual([station]);
    const scoped = await request(app)
      .get("/api/v1/kitchen/tickets")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential);
    expect(scoped.status).toBe(200);
    expect(scoped.body).toHaveLength(0);
  });
  it("revalidates queued commands after assignment changes and revocation", async () => {
    const credential = randomBytes(32).toString("base64url"),
      enrolled = await post("/devices/enroll", {
        name: "In-flight display",
        credential,
        stationIds: [seedIds.station],
      }),
      id = enrolled.body.id;
    const stale = await identity.authenticate(access, credential),
      input = await submitted(),
      ticket = (await get("/kitchen/tickets")).body.find(
        (t: any) => t.orderId === input.id,
      );
    const station = randomUUID();
    await db.exec(
      "INSERT INTO stations VALUES (:id,:tenant,:outlet,'New station')",
      { id: station, tenant: seedIds.tenant, outlet: seedIds.outlet },
    );
    const changed = await request(app)
      .patch(`/api/v1/devices/${id}/assignments`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", randomUUID())
      .set("X-Authority-Epoch", "1")
      .send({ expectedVersion: 1, stationIds: [station] });
    expect(changed.status).toBe(200);
    const instance = services(db, "cloud-local", "cloud");
    await expect(
      instance.commands.run(
        stale,
        randomUUID(),
        1,
        "kitchen.start",
        { id: ticket.itemId, expectedVersion: 1 },
        randomUUID(),
        (ctx) =>
          instance.ordering.kitchenAction(ctx, ticket.itemId, 1, "start"),
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORIZED" });
    const key = randomUUID();
    const revoked = await post(
      `/devices/${id}/revoke`,
      { expectedVersion: 2, reason: "Display replaced" },
      key,
    );
    expect(revoked.status).toBe(200);
    expect(
      (
        await post(
          `/devices/${id}/revoke`,
          { expectedVersion: 2, reason: "Display replaced" },
          key,
        )
      ).body,
    ).toEqual(revoked.body);
    const work = async () => {
      throw new Error("Revoked command must not run");
    };
    await expect(
      instance.commands.run(
        stale,
        randomUUID(),
        1,
        "kitchen.start",
        {},
        randomUUID(),
        work,
      ),
    ).rejects.toMatchObject({ code: "DEVICE_REVOKED" });
    const read = await request(app)
      .get("/api/v1/kitchen/tickets")
      .set("Authorization", `Bearer ${access}`)
      .set("X-Device-Token", credential);
    expect(read.status).toBe(403);
    const [row] = await db.rows(
      "SELECT status,version FROM kitchen_ticket_items WHERE id=:id",
      { id: ticket.itemId },
    );
    expect(row!.status).toBe("queued");
    expect(row!.version).toBe(1);
  });
  it("rejects stale concurrent management and unauthorized outlet device IDs", async () => {
    const enrolled = await post("/devices/enroll", {
        name: "Race display",
        credential: randomBytes(32).toString("base64url"),
        stationIds: [seedIds.station],
      }),
      id = enrolled.body.id;
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        post(`/devices/${id}/revoke`, {
          expectedVersion: 1,
          reason: "Retired",
        }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    expect(
      await db.rows(
        "SELECT event_id FROM entity_changes WHERE event_json->>'aggregateId'=:id AND event_json->>'type'='device.revoked'",
        { id },
      ),
    ).toHaveLength(1);
    expect(
      (
        await post(`/devices/${id}/revoke`, {
          expectedVersion: 2,
          reason: "   ",
        })
      ).status,
    ).toBe(400);
    // A valid but inaccessible device ID is indistinguishable from a missing one.
    const tenant = randomUUID(),
      outlet = randomUUID(),
      foreign = randomUUID();
    await db.exec(
      "INSERT INTO tenants VALUES (:tenant,'Other',now());INSERT INTO outlets(id,tenant_id,name) VALUES (:outlet,:tenant,'Other');INSERT INTO devices(id,tenant_id,outlet_id,name,credential_hash) VALUES (:id,:tenant,:outlet,'Other device',:hash)",
      {
        tenant,
        outlet,
        id: foreign,
        hash: hashToken(randomBytes(32).toString("base64url")),
      },
    );
    expect(
      (
        await post(`/devices/${foreign}/revoke`, {
          expectedVersion: 1,
          reason: "Forbidden",
        })
      ).status,
    ).toBe(404);
    const bad = await request(app)
      .patch(`/api/v1/devices/${foreign}/assignments`)
      .set("Authorization", `Bearer ${access}`)
      .set("Idempotency-Key", randomUUID())
      .set("X-Authority-Epoch", "1")
      .send({ expectedVersion: 1, stationIds: [seedIds.station] });
    expect(bad.status).toBe(404);
  });
  it("disconnects an established revoked device socket while keeping manager sockets connected", async () => {
    const credential = randomBytes(32).toString("base64url"),
      enrolled = await post("/devices/enroll", {
        name: "Live revoke display",
        credential,
        stationIds: [seedIds.station],
      }),
      id = enrolled.body.id;
    const device = connect(socketUrl, {
        auth: { token: access, deviceToken: credential },
        autoConnect: false,
        reconnection: false,
      }),
      manager = connect(socketUrl, {
        auth: { token: access },
        autoConnect: false,
        reconnection: false,
      });
    const connected = (socket: Socket) =>
      new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", reject);
        socket.connect();
      });
    try {
      await Promise.all([connected(device), connected(manager)]);
      const disconnected = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Revoked socket remained connected")),
          3000,
        );
        device.once("disconnect", (reason) => {
          clearTimeout(timer);
          resolve(reason);
        });
      });
      expect(
        (
          await post(`/devices/${id}/revoke`, {
            expectedVersion: 1,
            reason: "Device lost",
          })
        ).status,
      ).toBe(200);
      while (await publishOutbox(db, realtime)) {
        /* drain pending committed hints */
      }
      expect(await disconnected).toBe("io server disconnect");
      expect(manager.connected).toBe(true);
      const rejected = new Promise<Error>((resolve) => {
        device.once("connect_error", resolve);
        device.connect();
      });
      expect((await rejected).message).toBe("Unauthorized");
    } finally {
      device.disconnect();
      manager.disconnect();
    }
  });

  it("keeps multi-line orders in preparation until every required item is bumped", async () => {
    const input = order();
    input.items.push({ ...input.items[0]!, id: randomUUID() });
    expect((await post("/orders", input)).status).toBe(201);
    await post(`/orders/${input.id}/submit`, { expectedVersion: 1 });
    const tickets = (await get("/kitchen/tickets")).body.filter(
      (t: any) => t.orderId === input.id,
    );
    expect(tickets).toHaveLength(2);
    await post(`/kitchen/items/${tickets[0].itemId}/bump`, {
      expectedVersion: 1,
    });
    expect((await get(`/orders/${input.id}`)).body.status).toBe("preparing");
    await post(`/kitchen/items/${tickets[1].itemId}/bump`, {
      expectedVersion: 1,
    });
    expect((await get(`/orders/${input.id}`)).body.status).toBe("ready");
    await post(`/kitchen/items/${tickets[0].itemId}/recall`, {
      expectedVersion: 2,
    });
    expect((await get(`/orders/${input.id}`)).body.status).toBe("preparing");
  });
  it("scopes each kitchen action to the authenticated outlet", async () => {
    const input = await submitted(),
      ticket = (await get("/kitchen/tickets")).body.find(
        (t: any) => t.orderId === input.id,
      );
    const outlet = await post("/outlets", { name: "Isolated kitchen" });
    const login = await request(app).post("/api/v1/auth/login").send({
      tenantId: seedIds.tenant,
      outletId: outlet.body.id,
      email: "owner@kdsfac.local",
      password,
    });
    expect(login.status).toBe(200);
    for (const action of ["start", "bump", "recall"]) {
      const r = await request(app)
        .post(`/api/v1/kitchen/items/${ticket.itemId}/${action}`)
        .set("Authorization", `Bearer ${login.body.accessToken}`)
        .set("Idempotency-Key", randomUUID())
        .set("X-Authority-Epoch", "1")
        .send({ expectedVersion: 1 });
      expect(r.status).toBe(404);
    }
    const [stored] = await db.rows(
      "SELECT version,status FROM kitchen_ticket_items WHERE id=:id",
      { id: ticket.itemId },
    );
    expect(stored!.version).toBe(1);
    expect(stored!.status).toBe("queued");
  });

  it("returns a scoped context without requiring cashier or kitchen permissions", async () => {
    const result = await get("/context");
    expect(result.status).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    const context = sessionContextSchema.parse(result.body);
    expect(context.outlet.id).toBe(seedIds.outlet);
    expect(context.principal.tenantId).toBe(seedIds.tenant);
    expect(context.server.canWrite).toBe(true);
    const login = await request(app).post("/api/v1/auth/login").send({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      email: "cook@kdsfac.local",
      password,
    });
    expect(login.status).toBe(200);
    const kitchen = await request(app)
      .get("/api/v1/context")
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .set("X-Device-Token", deviceCredential);
    expect(kitchen.status).toBe(200);
    expect(kitchen.body.principal.permissions).not.toContain("orders.read");
    expect(kitchen.body.principal.deviceId).toBeDefined();
    expect(kitchen.body.principal.stationIds).toEqual([seedIds.station]);
    const forged = await request(app)
      .get("/api/v1/context")
      .query({ outletId: randomUUID(), tenantId: randomUUID() })
      .set("Authorization", `Bearer ${access}`);
    expect(forged.body.outlet.id).toBe(seedIds.outlet);
  });
  it("reports changed authority metadata without promoting the connected server", async () => {
    const before = await get("/context");
    try {
      await db.exec(
        "UPDATE outlet_authorities SET authority_epoch=12,authority_node_id='outlet-edge-001',mode='edge_primary' WHERE outlet_id=:id",
        { id: seedIds.outlet },
      );
      const result = await get("/context");
      expect(result.body.authority).toEqual({
        epoch: 12,
        nodeId: "outlet-edge-001",
        mode: "edge_primary",
      });
      expect(result.body.server.canWrite).toBe(false);
    } finally {
      await db.exec(
        "UPDATE outlet_authorities SET authority_epoch=:epoch,authority_node_id=:node,mode=:mode WHERE outlet_id=:id",
        {
          id: seedIds.outlet,
          epoch: before.body.authority.epoch,
          node: before.body.authority.nodeId,
          mode: before.body.authority.mode,
        },
      );
    }
  });
  it("refreshes a real expired session and signs out through the shared online client", async () => {
    let lastToken = "";
    let latestRefresh = "";
    let refreshes = 0;
    const fetcher: typeof fetch = async (input, options) => {
      const path = String(input),
        headers = new Headers(options?.headers),
        authorization = headers.get("Authorization");
      if (authorization) lastToken = authorization.slice(7);
      const result = await fetch(new URL(path, socketUrl), options);
      if (path.endsWith("/auth/refresh")) {
        refreshes++;
        const data = await result.clone().json();
        latestRefresh = data.refreshToken;
      }
      return result;
    };
    const client = new ApiClient(fetcher);
    await client.login({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      email: "owner@kdsfac.local",
      password,
    });
    const initial = await client.workspace();
    expect(initial.menu).toHaveLength(1);
    expect(initial.context.outlet.id).toBe(seedIds.outlet);
    const oldToken = lastToken;
    await db.exec(
      "UPDATE refresh_sessions SET access_expires_at=now()-interval '1 second' WHERE access_hash=:hash",
      { hash: hashToken(oldToken) },
    );
    const recovered = await client.workspace();
    expect(recovered.context.principal.actorId).toBe(seedIds.user);
    expect(refreshes).toBe(1);
    expect(lastToken).not.toBe(oldToken);
    const input = order(),
      created = (await client.request("/orders", input, randomUUID())) as {
        id: string;
        totalMinor: number;
      };
    expect(created.id).toBe(input.id);
    expect(created.totalMinor).toBe(1700);
    const activeToken = lastToken;
    await client.logout();
    expect(
      (
        await request(app)
          .get("/api/v1/me")
          .set("Authorization", `Bearer ${activeToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post("/api/v1/auth/refresh")
          .send({ refreshToken: latestRefresh })
      ).status,
    ).toBe(401);
  });
  it("rotates refresh sessions and revokes the previous access token", async () => {
    const result = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: refresh });
    expect(result.status).toBe(200);
    expect((await get("/me")).status).toBe(401);
    expect(
      (
        await request(app)
          .post("/api/v1/auth/refresh")
          .send({ refreshToken: refresh })
      ).status,
    ).toBe(401);
    access = result.body.accessToken;
    expect((await get("/me")).status).toBe(200);
  });
});

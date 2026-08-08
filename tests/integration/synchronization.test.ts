import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it } from "vitest";
import request from "supertest";
import { Database } from "../../packages/database/src/index.js";
import { seed, seedIds } from "../../packages/database/src/seed.js";
import { services } from "../../apps/api/src/bootstrap/services.js";
import { createApp } from "../../apps/api/src/http/app.js";
import {
  syncSnapshotSchema,
  type PendingOperation,
} from "../../packages/contracts/src/index.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw new Error("Use a disposable TEST_DATABASE_URL ending in _test");
const admin = new Database(url),
  schema = `sync_${randomUUID().replaceAll("-", "")}`,
  scoped = new URL(url);
scoped.searchParams.set("options", `-c search_path=${schema}`);
const db = new Database(scoped.toString());
const { app } = createApp(db, {
  nodeId: "cloud-local",
  role: "cloud",
  origin: "http://localhost",
});
const password = "synchronization-test-password";
let access = "",
  cook = "",
  deviceId = "";
const credential = randomBytes(32).toString("base64url");
const post = (path: string, body: unknown, key = randomUUID()) =>
  request(app)
    .post(`/api/v1${path}`)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", key)
    .set("X-Authority-Epoch", "1")
    .send(body);
const get = (path: string, token = access, device = credential) =>
  request(app)
    .get(`/api/v1${path}`)
    .set("Authorization", `Bearer ${token}`)
    .set("X-Device-Token", device);
const push = (op: PendingOperation, token = access, device = credential) =>
  request(app)
    .post("/api/v1/sync/push")
    .set("Authorization", `Bearer ${token}`)
    .set("X-Device-Token", device)
    .send({ protocolVersion: 1, operation: op });
function create(): PendingOperation {
  const id = randomUUID();
  return {
    operationId: randomUUID(),
    deviceId,
    outletId: seedIds.outlet,
    authorityEpoch: 1,
    clientSequence: 1,
    createdAt: new Date().toISOString(),
    type: "order.create",
    aggregateId: id,
    expectedVersion: 0,
    payload: {
      id,
      type: "takeaway",
      paymentPolicy: "pay_later",
      items: [
        {
          id: randomUUID(),
          menuItemId: seedIds.menu,
          quantity: 1,
          notes: "Sync order",
        },
      ],
    },
  };
}
async function submitted() {
  const operation = create();
  expect((await push(operation)).body.status).toBe("applied");
  expect(
    (
      await push({
        ...operation,
        operationId: randomUUID(),
        type: "order.submit",
        expectedVersion: 1,
        payload: {},
      })
    ).body.status,
  ).toBe("applied");
  const tickets = (await get("/kitchen/tickets")).body;
  return tickets.find(
    (ticket: any) => ticket.orderId === operation.aggregateId,
  );
}
beforeAll(async () => {
  await admin.exec(`CREATE SCHEMA ${schema}`);
  await db.migrate();
  await seed(db, password);
  const login = (email: string) =>
    request(app).post("/api/v1/auth/login").send({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      email,
      password,
    });
  access = (await login("owner@kdsfac.local")).body.accessToken;
  const enrolled = await post("/devices/enroll", {
    name: "Sync display",
    credential,
    stationIds: [seedIds.station],
  });
  expect(enrolled.status).toBe(201);
  deviceId = enrolled.body.id;
  expect(
    (
      await post("/staff", {
        email: "sync-cook@test.local",
        password,
        bundle: "cook",
      })
    ).status,
  ).toBe(201);
  cook = (await login("sync-cook@test.local")).body.accessToken;
});
afterAll(async () => {
  await db.close();
  await admin.exec(`DROP SCHEMA ${schema} CASCADE`);
  await admin.close();
});

it("replays concurrent pushes exactly once and shares receipts with REST", async () => {
  const op = create();
  const results = await Promise.all(Array.from({ length: 8 }, () => push(op)));
  expect(results.every((result) => result.status === 200)).toBe(true);
  expect(
    results.filter((result) => result.body.status === "applied"),
  ).toHaveLength(1);
  expect(
    results.filter((result) => result.body.status === "already_applied"),
  ).toHaveLength(7);
  const rest = await request(app)
    .post("/api/v1/orders")
    .set("Authorization", `Bearer ${access}`)
    .set("X-Device-Token", credential)
    .set("Idempotency-Key", op.operationId)
    .set("X-Authority-Epoch", "1")
    .send(op.payload);
  expect(rest.status).toBe(201);
  expect(rest.body).toEqual(results[0]!.body.result);
  const changed = await push({
    ...op,
    payload: { ...op.payload, paymentPolicy: "pay_at_counter" },
  });
  expect(changed.body.status).toBe("needs_resolution");
  expect(changed.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  const [count] = await db.rows(
    "SELECT count(*)::int AS n FROM orders WHERE id=:id",
    { id: op.aggregateId },
  );
  expect(count!.n).toBe(1);
});

it("preserves durable version conflicts and applies kitchen retries once", async () => {
  const ticket = await submitted();
  const op = {
    ...create(),
    type: "kitchen.item.start",
    aggregateId: ticket.itemId,
    expectedVersion: 1,
    payload: {},
  };
  const first = await push(op, cook);
  expect(first.body.status).toBe("applied");
  expect((await push(op, cook)).body).toMatchObject({
    status: "already_applied",
    result: first.body.result,
  });
  const stale = { ...op, operationId: randomUUID(), type: "kitchen.item.bump" };
  const rejected = await push(stale, cook);
  expect(rejected.body).toMatchObject({
    status: "needs_resolution",
    error: { code: "VERSION_CONFLICT" },
  });
  expect((await push(stale, cook)).body).toEqual(rejected.body);
  const [count] = await db.rows(
    "SELECT count(*)::int AS n FROM client_operations WHERE id=:id",
    { id: stale.operationId },
  );
  expect(count!.n).toBe(1);
});

it("rejects unauthorized actors, foreign scope and stale authority without mutating", async () => {
  const op = create();
  expect((await push(op, cook)).body).toMatchObject({
    status: "rejected",
    error: { code: "NOT_AUTHORIZED" },
  });
  expect((await push({ ...op, outletId: randomUUID() })).body.status).toBe(
    "rejected",
  );
  expect((await push({ ...op, deviceId: randomUUID() })).body.status).toBe(
    "rejected",
  );
  const noDevice = await request(app)
    .post("/api/v1/sync/push")
    .set("Authorization", `Bearer ${access}`)
    .send({ protocolVersion: 1, operation: op });
  expect(noDevice.body.status).toBe("rejected");
  expect((await push({ ...op, authorityEpoch: 99 })).body).toMatchObject({
    status: "needs_resolution",
    error: { code: "OUTLET_AUTHORITY_CHANGED" },
  });
  expect((await get(`/orders/${op.aggregateId}`)).status).toBe(404);
});

it("rechecks live permissions before replaying a previously applied operation", async () => {
  const ticket = await submitted();
  const op = {
    ...create(),
    type: "kitchen.item.start",
    aggregateId: ticket.itemId,
    expectedVersion: 1,
    payload: {},
  };
  expect((await push(op, cook)).body.status).toBe("applied");
  const [membership] = await db.rows(
    "SELECT r.role_id FROM user_outlet_roles r JOIN users u ON u.id=r.user_id AND u.tenant_id=r.tenant_id WHERE u.email='sync-cook@test.local' AND r.outlet_id=:outlet",
    { outlet: seedIds.outlet },
  );
  await db.exec(
    "DELETE FROM role_permissions WHERE role_id=:role AND permission='kitchen.start'",
    { role: membership!.role_id },
  );
  try {
    expect((await push(op, cook)).body).toMatchObject({
      status: "rejected",
      error: { code: "NOT_AUTHORIZED" },
    });
  } finally {
    await db.exec(
      "INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES (:tenant,:role,'kitchen.start')",
      { tenant: seedIds.tenant, role: membership!.role_id },
    );
  }
});

it("validates versions and protocol before accepting a command", async () => {
  const op = create();
  const future = await request(app)
    .post("/api/v1/sync/push")
    .set("Authorization", `Bearer ${access}`)
    .send({ protocolVersion: 2, operation: op });
  expect(future.status).toBe(400);
  expect(
    (await push({ ...op, aggregateId: randomUUID() })).body.error.code,
  ).toBe("INVALID_OPERATION");
  expect(
    (
      await push({
        ...op,
        type: "kitchen.item.bump",
        expectedVersion: 0,
        payload: {},
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await push({
        ...op,
        type: "kitchen.item.bump",
        expectedVersion: 1,
        payload: { expectedVersion: 2 },
      })
    ).body.error.code,
  ).toBe("INVALID_OPERATION");
});

it("returns coherent snapshots with a recoverable cursor and scoped kitchen views", async () => {
  const ticket = await submitted();
  const snapshot = syncSnapshotSchema.parse((await get("/sync/snapshot")).body);
  expect(snapshot.context.principal.deviceId).toBe(deviceId);
  expect(
    snapshot.recentOrders.some((order) => order.id === ticket.orderId),
  ).toBe(true);
  expect(snapshot.tickets.some((item) => item.itemId === ticket.itemId)).toBe(
    true,
  );
  const op = {
    ...create(),
    type: "kitchen.item.bump",
    aggregateId: ticket.itemId,
    expectedVersion: 1,
    payload: {},
  };
  expect((await push(op, cook)).body.status).toBe("applied");
  const pulled = await get(`/sync/pull?cursor=${snapshot.cursor}`);
  expect(pulled.status).toBe(200);
  expect(
    pulled.body.changes.some(
      (change: any) => change.event.aggregateId === ticket.itemId,
    ),
  ).toBe(true);
  const kitchen = syncSnapshotSchema.parse(
    (await get("/sync/snapshot", cook)).body,
  );
  expect(kitchen.menu).toEqual([]);
  expect(kitchen.recentOrders).toEqual([]);
  expect(
    kitchen.tickets.every((item) => item.stationId === seedIds.station),
  ).toBe(true);
  expect((await get("/sync/pull", cook)).status).toBe(403);
  const noDevice = await request(app)
    .get("/api/v1/sync/snapshot")
    .set("Authorization", `Bearer ${cook}`);
  expect(noDevice.status).toBe(403);
  expect(
    (await get("/sync/pull?cursor=9223372036854775807")).body.error.code,
  ).toBe("SYNC_SNAPSHOT_REQUIRED");
});

it("serializes snapshots behind outlet writes so the view and watermark agree", async () => {
  const operation = create();
  const tx = await db.sequelize.transaction();
  try {
    await db.rows(
      "SELECT outlet_id FROM outlet_authorities WHERE outlet_id=:id FOR UPDATE",
      { id: seedIds.outlet },
      tx,
    );
    const response = get("/sync/snapshot").then((result) => result);
    const deadline = Date.now() + 5000;
    let waiting = false;
    while (Date.now() < deadline) {
      const [row] = await admin.rows(
        `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%stream_sequence::text AS cursor%FOR SHARE%'`,
      );
      if (row!.n > 0) {
        waiting = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(waiting).toBe(true);
    const p = await createApp(db, {
      nodeId: "cloud-local",
      role: "cloud",
      origin: "http://localhost",
    }).identity.authenticate(access, credential);
    await services(db, "cloud-local", "cloud").ordering.create(
      { principal: p, tx, requestId: randomUUID() },
      operation.payload as Parameters<
        ReturnType<typeof services>["ordering"]["create"]
      >[1],
    );
    await tx.commit();
    const snapshot = syncSnapshotSchema.parse((await response).body);
    expect(
      snapshot.recentOrders.some((order) => order.id === operation.aggregateId),
    ).toBe(true);
    const [authority] = await db.rows(
      "SELECT stream_sequence::text AS cursor FROM outlet_authorities WHERE outlet_id=:id",
      { id: seedIds.outlet },
    );
    expect(snapshot.cursor).toBe(authority!.cursor);
  } catch (error) {
    if (!tx.finished) await tx.rollback();
    throw error;
  }
});

it("honors reassignment and revoked devices for queued commands and snapshots", async () => {
  const ticket = await submitted(),
    stationId = randomUUID();
  expect(
    (await post("/stations", { id: stationId, name: "Other sync station" }))
      .status,
  ).toBe(201);
  const patch = await request(app)
    .patch(`/api/v1/devices/${deviceId}/assignments`)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", randomUUID())
    .set("X-Authority-Epoch", "1")
    .send({ expectedVersion: 1, stationIds: [stationId] });
  expect(patch.status).toBe(200);
  const op = {
    ...create(),
    type: "kitchen.item.bump",
    aggregateId: ticket.itemId,
    expectedVersion: 1,
    payload: {},
  };
  expect((await push(op, cook)).body).toMatchObject({
    status: "rejected",
    error: { code: "NOT_AUTHORIZED" },
  });
  const snapshot = syncSnapshotSchema.parse(
    (await get("/sync/snapshot", cook)).body,
  );
  expect(snapshot.context.principal.stationIds).toEqual([stationId]);
  expect(snapshot.tickets).toEqual([]);
  expect(
    (
      await post(`/devices/${deviceId}/revoke`, {
        expectedVersion: 2,
        reason: "Regression complete",
      })
    ).status,
  ).toBe(200);
  expect((await push(op, cook)).status).toBe(403);
  expect((await get("/sync/snapshot", cook)).status).toBe(403);
});

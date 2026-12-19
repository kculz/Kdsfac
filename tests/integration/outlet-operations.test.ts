import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, afterAll, it, expect } from "vitest";
import request from "supertest";
import { Database } from "../../packages/database/src/index.js";
import { seed, seedIds } from "../../packages/database/src/seed.js";
import {
  hashToken,
  hashPassword,
} from "../../packages/database/src/password.js";
import { createApp } from "../../apps/api/src/http/app.js";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw new Error("Use a disposable TEST_DATABASE_URL ending in _test");
const admin = new Database(url),
  schema = "operations_" + randomUUID().replaceAll("-", ""),
  scoped = new URL(url);
scoped.searchParams.set("options", `-c search_path=${schema}`);
const db = new Database(scoped.toString()),
  password = "operations-test-password";
const { app } = createApp(db, {
  nodeId: "cloud-local",
  role: "cloud",
  origin: "http://localhost",
});
let access = "",
  cookToken = "";
const secret = () => randomBytes(32).toString("base64url");
const post = (
  path: string,
  body: unknown,
  key = randomUUID(),
  token = access,
) =>
  request(app)
    .post("/api/v1" + path)
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", key)
    .set("X-Authority-Epoch", "1")
    .send(body);
const patch = (path: string, body: unknown, key = randomUUID()) =>
  request(app)
    .patch("/api/v1" + path)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", key)
    .set("X-Authority-Epoch", "1")
    .send(body);
const get = (path: string, token = access) =>
  request(app)
    .get("/api/v1" + path)
    .set("Authorization", `Bearer ${token}`);
const login = (email: string, outletId = seedIds.outlet) =>
  request(app)
    .post("/api/v1/auth/login")
    .send({ tenantId: seedIds.tenant, outletId, email, password });
async function draft() {
  const id = randomUUID();
  const result = await post("/orders", {
    id,
    type: "takeaway",
    paymentPolicy: "pay_at_counter",
    items: [
      { id: randomUUID(), menuItemId: seedIds.menu, quantity: 1, notes: "" },
    ],
  });
  expect(result.status).toBe(201);
  return result.body;
}
beforeAll(async () => {
  await admin.exec(`CREATE SCHEMA ${schema}`);
  await db.migrate();
  await seed(db, password);
  const session = await login("owner@kdsfac.local");
  expect(session.status).toBe(200);
  access = session.body.accessToken;
});
afterAll(async () => {
  await db.close();
  await admin.exec(`DROP SCHEMA ${schema} CASCADE`);
  await admin.close();
});
it("configures and versions stations/menu while preserving purchased snapshots and routes", async () => {
  const stationId = randomUUID(),
    key = randomUUID(),
    input = { id: stationId, name: "Fryer" };
  expect((await post("/stations", input, key)).status).toBe(201);
  expect((await post("/stations", input, key)).body.version).toBe(1);
  expect(
    (
      await patch(`/stations/${stationId}`, {
        expectedVersion: 1,
        name: "Fryer station",
      })
    ).body.version,
  ).toBe(2);
  expect(
    (
      await patch(`/stations/${stationId}`, {
        expectedVersion: 1,
        name: "Stale",
      })
    ).status,
  ).toBe(409);
  const menu = {
    id: randomUUID(),
    name: "Chips",
    priceMinor: 225,
    currency: "USD",
    stationId,
  };
  expect((await post("/menu/items", menu)).status).toBe(201);
  const id = randomUUID(),
    created = await post("/orders", {
      id,
      type: "takeaway",
      paymentPolicy: "pay_later",
      items: [
        {
          id: randomUUID(),
          menuItemId: menu.id,
          quantity: 2,
          notes: "Extra crisp",
        },
      ],
    });
  expect(created.body.totalMinor).toBe(450);
  expect(
    (
      await patch(`/menu/items/${menu.id}`, {
        expectedVersion: 1,
        name: "New chips",
        priceMinor: 500,
        currency: "USD",
        stationId: seedIds.station,
        active: false,
      })
    ).status,
  ).toBe(200);
  expect(
    (await get("/menu/items")).body.some((i: any) => i.id === menu.id),
  ).toBe(false);
  expect(
    (await get("/catalog/items")).body.find((i: any) => i.id === menu.id)
      .version,
  ).toBe(2);
  expect(
    (await post(`/orders/${id}/submit`, { expectedVersion: 1 })).status,
  ).toBe(200);
  const order = (await get(`/orders/${id}`)).body;
  expect(order.totalMinor).toBe(450);
  expect(order.items[0].name).toBe("Chips");
  expect(order.items[0].stationId).toBe(stationId);
  const ticket = (await get("/kitchen/tickets")).body.find(
    (t: any) => t.orderId === id,
  );
  expect(ticket.stationId).toBe(stationId);
  expect(ticket.notes).toBe("Extra crisp");
  expect(
    (
      await post("/orders", {
        id: randomUUID(),
        type: "takeaway",
        paymentPolicy: "pay_later",
        items: [{ id: randomUUID(), menuItemId: menu.id, quantity: 1 }],
      })
    ).status,
  ).toBe(422);
});
it("amends drafts with optimistic concurrency and keeps submitted lines immutable", async () => {
  const order = await draft(),
    key = randomUUID(),
    body = {
      expectedVersion: 1,
      items: [
        {
          id: order.items[0].id,
          menuItemId: seedIds.menu,
          quantity: 3,
          notes: "No onions",
        },
      ],
    };
  const result = await post(`/orders/${order.id}/amend`, body, key);
  expect(result.status).toBe(200);
  expect(result.body.totalMinor).toBe(2550);
  expect(result.body.version).toBe(2);
  expect((await post(`/orders/${order.id}/amend`, body, key)).body).toEqual(
    result.body,
  );
  expect((await post(`/orders/${order.id}/amend`, body)).status).toBe(409);
  await post(`/orders/${order.id}/submit`, { expectedVersion: 2 });
  const blocked = await post(`/orders/${order.id}/amend`, {
    ...body,
    expectedVersion: 3,
  });
  expect(blocked.status).toBe(409);
  expect(blocked.body.error.code).toBe("INVALID_TRANSITION");
  expect((await get(`/orders/${order.id}`)).body.items[0].notes).toBe(
    "No onions",
  );
});
it("cancels draft or queued orders once, retaining money and line history", async () => {
  for (const submitted of [false, true]) {
    const order = await draft();
    if (submitted)
      await post(`/orders/${order.id}/submit`, { expectedVersion: 1 });
    const key = randomUUID(),
      body = {
        expectedVersion: submitted ? 2 : 1,
        reason: "Customer changed plans",
      };
    const result = await post(`/orders/${order.id}/cancel`, body, key);
    expect(result.status).toBe(200);
    expect(result.body.status).toBe("cancelled");
    expect(result.body.paymentStatus).toBe("unpaid");
    expect(result.body.totalMinor).toBe(850);
    expect(result.body.items).toHaveLength(1);
    expect((await post(`/orders/${order.id}/cancel`, body, key)).body).toEqual(
      result.body,
    );
    expect(
      (await get("/kitchen/tickets")).body.filter(
        (t: any) => t.orderId === order.id,
      ),
    ).toHaveLength(0);
    expect(
      await db.rows(
        "SELECT event_id FROM entity_changes WHERE event_json->>'type'='order.cancelled' AND event_json->>'aggregateId'=:id",
        { id: order.id },
      ),
    ).toHaveLength(1);
  }
});
it("rejects cancellation after preparation starts without hiding kitchen work", async () => {
  const order = await draft();
  await post(`/orders/${order.id}/submit`, { expectedVersion: 1 });
  const ticket = (await get("/kitchen/tickets")).body.find(
    (t: any) => t.orderId === order.id,
  );
  await post(`/kitchen/items/${ticket.itemId}/start`, { expectedVersion: 1 });
  const current = (await get(`/orders/${order.id}`)).body;
  const result = await post(`/orders/${order.id}/cancel`, {
    expectedVersion: current.version,
    reason: "Too late",
  });
  expect(result.status).toBe(409);
  expect(
    (await get("/kitchen/tickets")).body.some(
      (t: any) => t.orderId === order.id,
    ),
  ).toBe(true);
  expect((await get(`/orders/${order.id}`)).body.status).toBe("preparing");
});
it("creates permission-bounded staff accounts without exposing password data", async () => {
  for (const bundle of ["cashier", "cook"]) {
    const email = bundle + "@operations.test",
      result = await post("/staff", { email, password, bundle });
    expect(result.status).toBe(201);
    expect(result.body.password).toBeUndefined();
    const session = await login(email);
    expect(session.status).toBe(200);
    if (bundle === "cook") cookToken = session.body.accessToken;
    else {
      expect(
        (
          await post(
            "/stations",
            { id: randomUUID(), name: "Forbidden" },
            randomUUID(),
            session.body.accessToken,
          )
        ).status,
      ).toBe(403);
      expect(
        (await get("/me", session.body.accessToken)).body.permissions,
      ).toContain("orders.amend");
    }
  }
  const staffEvents = await db.rows(
    "SELECT event_json FROM entity_changes WHERE event_json->>'type'='staff.created'",
  );
  expect(
    staffEvents.every((row) => row.event_json.payload.email === undefined),
  ).toBe(true);
  const list = await get("/staff");
  expect(JSON.stringify(list.body)).not.toContain(password);
  expect(JSON.stringify(list.body)).not.toContain("password_hash");
  const manager = await post("/staff", {
    email: "manager@operations.test",
    password,
    bundle: "manager",
  });
  expect(manager.status).toBe(201);
  expect((await login("manager@operations.test")).body.permissions).toContain(
    "outlets.create",
  );
  const user = randomUUID(),
    role = randomUUID();
  await db.exec(
    "INSERT INTO users VALUES (:user,:tenant,'limited@operations.test',:hash);INSERT INTO roles VALUES (:role,:tenant,'Limited');INSERT INTO role_permissions VALUES (:tenant,:role,'staff.manage');INSERT INTO user_outlet_roles VALUES (:tenant,:outlet,:user,:role)",
    {
      user,
      role,
      tenant: seedIds.tenant,
      outlet: seedIds.outlet,
      hash: hashPassword(password),
    },
  );
  const limited = await login("limited@operations.test");
  expect(
    (
      await post(
        "/staff",
        { email: "escalated@operations.test", password, bundle: "manager" },
        randomUUID(),
        limited.body.accessToken,
      )
    ).status,
  ).toBe(403);
});
it("pairs an authenticated staff display exactly once and stores only code/credential hashes", async () => {
  const code = secret(),
    pairing = await post("/devices/pairing-codes", {
      id: randomUUID(),
      name: "Paired grill",
      code,
      stationIds: [seedIds.station],
    });
  expect(pairing.status).toBe(201);
  expect(pairing.body.code).toBeUndefined();
  const attempts = Array.from({ length: 5 }, () => ({
    key: randomUUID(),
    credential: secret(),
  }));
  const results = await Promise.all(
    attempts.map((a) =>
      post(
        "/devices/pair",
        { code, credential: a.credential },
        a.key,
        cookToken,
      ),
    ),
  );
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 403)).toHaveLength(4);
  const index = results.findIndex((r) => r.status === 201),
    winner = attempts[index]!,
    result = results[index]!;
  expect(
    (
      await post(
        "/devices/pair",
        { code, credential: winner.credential },
        winner.key,
        cookToken,
      )
    ).body,
  ).toEqual(result.body);
  const view = await request(app)
    .get("/api/v1/kitchen/tickets")
    .set("Authorization", `Bearer ${cookToken}`)
    .set("X-Device-Token", winner.credential);
  expect(view.status).toBe(200);
  expect(view.body.every((t: any) => t.stationId === seedIds.station)).toBe(
    true,
  );
  const [stored] = await db.rows(
    "SELECT code_hash,consumed_at FROM device_pairings WHERE id=:id",
    { id: pairing.body.id },
  );
  expect(stored!.code_hash).toBe(hashToken(code));
  expect(stored!.consumed_at).not.toBeNull();
  const receiptText = JSON.stringify(
    await db.rows("SELECT result_json FROM client_operations"),
  );
  expect(receiptText).not.toContain(code);
  expect(receiptText).not.toContain(winner.credential);
  expect(receiptText).not.toContain(password);
});
it("rejects expired pairing codes and foreign station configuration", async () => {
  const code = secret(),
    id = randomUUID();
  await post("/devices/pairing-codes", {
    id,
    name: "Expired",
    code,
    stationIds: [seedIds.station],
  });
  await db.exec(
    "UPDATE device_pairings SET expires_at=now()-interval '1 second' WHERE id=:id",
    { id },
  );
  expect(
    (
      await post(
        "/devices/pair",
        { code, credential: secret() },
        randomUUID(),
        cookToken,
      )
    ).status,
  ).toBe(403);
  const tenant = randomUUID(),
    outlet = randomUUID(),
    station = randomUUID();
  await db.exec(
    "INSERT INTO tenants VALUES (:tenant,'Foreign',now());INSERT INTO outlets(id,tenant_id,name) VALUES (:outlet,:tenant,'Foreign');INSERT INTO stations(id,tenant_id,outlet_id,name) VALUES (:station,:tenant,:outlet,'Foreign')",
    { tenant, outlet, station },
  );
  expect(
    (
      await post("/menu/items", {
        id: randomUUID(),
        name: "Foreign route",
        priceMinor: 100,
        currency: "USD",
        stationId: station,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await post("/devices/pairing-codes", {
        id: randomUUID(),
        name: "Foreign pairing",
        code: secret(),
        stationIds: [station],
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await patch(`/stations/${station}`, {
        name: "Forbidden",
        expectedVersion: 1,
      })
    ).status,
  ).toBe(404);
});
it("switches only between assigned outlets and rotates the previous session", async () => {
  const created = await post("/outlets", { name: "New operating outlet" });
  expect(created.status).toBe(201);
  const session = await login("owner@kdsfac.local");
  const switched = await request(app)
    .post("/api/v1/auth/switch-outlet")
    .set("Authorization", `Bearer ${session.body.accessToken}`)
    .send({ outletId: created.body.id });
  expect(switched.status).toBe(200);
  expect((await get("/me", session.body.accessToken)).status).toBe(401);
  expect(
    (await get("/context", switched.body.accessToken)).body.outlet.id,
  ).toBe(created.body.id);
  expect((await get("/outlets", switched.body.accessToken)).body).toHaveLength(
    2,
  );
  const denied = await request(app)
    .post("/api/v1/auth/switch-outlet")
    .set("Authorization", `Bearer ${switched.body.accessToken}`)
    .send({ outletId: randomUUID() });
  expect(denied.status).toBe(403);
  expect(
    (await get("/context", switched.body.accessToken)).body.outlet.id,
  ).toBe(created.body.id);
});

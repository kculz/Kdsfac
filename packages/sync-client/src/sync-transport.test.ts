import { expect, it } from "vitest";
import { ApiClient } from "./api-client.js";
import { ApiSyncTransport } from "./sync-transport.js";
import type { PendingOperation } from "@kdsfac/contracts";
const id = "10000000-0000-4000-8000-000000000001";
const operation: PendingOperation = {
  operationId: id,
  deviceId: id,
  outletId: id,
  authorityEpoch: 7,
  clientSequence: 1,
  createdAt: "2026-11-08T00:00:00Z",
  type: "kitchen.item.bump",
  aggregateId: id,
  expectedVersion: 3,
  payload: {},
};
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
it("refreshes authentication without changing a queued operation's epoch, identity or payload", async () => {
  const sent: RequestInit[] = [];
  const client = new ApiClient(async (input, options) => {
    const path = String(input);
    if (path.endsWith("/auth/login") || path.endsWith("/auth/refresh"))
      return response({
        accessToken: path,
        refreshToken: "x".repeat(43),
        expiresIn: 900,
      });
    if (path.endsWith("/sync/push")) {
      sent.push(options!);
      return sent.length === 1
        ? response(
            { error: { code: "NOT_AUTHORIZED", message: "Expired" } },
            401,
          )
        : response({
            protocolVersion: 1,
            operationId: id,
            status: "already_applied",
            result: { version: 4 },
          });
    }
    throw new Error("Unexpected route");
  });
  await client.login(
    {
      tenantId: id,
      outletId: id,
      email: "cook@test.local",
      password: "test-password",
    },
    "device-token",
  );
  expect((await new ApiSyncTransport(client).push(operation)).status).toBe(
    "already_applied",
  );
  expect(sent).toHaveLength(2);
  expect(sent[0]!.body).toBe(sent[1]!.body);
  expect(JSON.parse(String(sent[1]!.body))).toEqual({
    protocolVersion: 1,
    operation,
  });
  expect(sent[1]!.headers).toMatchObject({ "X-Device-Token": "device-token" });
});
it("rejects a receipt for another operation instead of acknowledging the queued command", async () => {
  const client = new ApiClient(async (input) =>
    response(
      String(input).endsWith("/auth/login")
        ? {
            accessToken: "access",
            refreshToken: "x".repeat(43),
            expiresIn: 900,
          }
        : {
            protocolVersion: 1,
            operationId: "20000000-0000-4000-8000-000000000001",
            status: "applied",
          },
    ),
  );
  await client.login({
    tenantId: id,
    outletId: id,
    email: "cook@test.local",
    password: "test-password",
  });
  await expect(new ApiSyncTransport(client).push(operation)).rejects.toThrow(
    "another operation",
  );
});
it("validates stored commands before sending and rejects unsupported response protocols", async () => {
  let pushes = 0;
  const client = new ApiClient(async (input) => {
    if (String(input).endsWith("/auth/login"))
      return response({
        accessToken: "access",
        refreshToken: "x".repeat(43),
        expiresIn: 900,
      });
    pushes++;
    return response({ protocolVersion: 2, operationId: id, status: "applied" });
  });
  await client.login({
    tenantId: id,
    outletId: id,
    email: "cook@test.local",
    password: "test-password",
  });
  const transport = new ApiSyncTransport(client);
  await expect(
    transport.push({ ...operation, authorityEpoch: -1 }),
  ).rejects.toThrow();
  expect(pushes).toBe(0);
  await expect(transport.push(operation)).rejects.toThrow();
  expect(pushes).toBe(1);
});

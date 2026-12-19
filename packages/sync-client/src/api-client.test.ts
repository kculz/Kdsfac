import { describe, it, expect, vi } from "vitest";
import type { SessionContext } from "@kdsfac/contracts";
import { ApiClient } from "./api-client.js";
const ids = {
  tenant: "10000000-0000-4000-8000-000000000001",
  outlet: "10000000-0000-4000-8000-000000000002",
  actor: "10000000-0000-4000-8000-000000000003",
  device: "10000000-0000-4000-8000-000000000004",
};
const login = {
  tenantId: ids.tenant,
  outletId: ids.outlet,
  email: "test@example.com",
  password: "test-password",
};
const tokens = (suffix = "one") => ({
  accessToken: "access-" + suffix,
  refreshToken: "refresh-" + suffix,
  expiresIn: 900,
});
const context = (
  permissions = ["orders.read"],
  device = false,
  canWrite = true,
): SessionContext => ({
  principal: {
    tenantId: ids.tenant,
    outletId: ids.outlet,
    actorId: ids.actor,
    permissions,
    ...(device ? { deviceId: ids.device, stationIds: [] } : {}),
  },
  outlet: { id: ids.outlet, name: "Demo outlet" },
  authority: { nodeId: "cloud-local", epoch: 12, mode: "cloud_primary" },
  server: { nodeId: "cloud-local", role: "cloud", canWrite },
});
const response = (value: unknown, status = 200) =>
  new Response(value === undefined ? null : JSON.stringify(value), { status });
const unauthorized = () =>
  response({ error: { code: "NOT_AUTHORIZED", message: "Expired" } }, 401);
function mock(
  handler: (path: string, options: RequestInit) => Promise<Response> | Response,
) {
  return vi.fn((input: Parameters<typeof fetch>[0], options?: RequestInit) =>
    Promise.resolve(handler(String(input), options ?? {})),
  ) as ReturnType<typeof vi.fn<typeof fetch>>;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
describe("online authenticated client", () => {
  it("binds native browser-style fetch to its owning global object", async () => {
    const strictFetch = function (
      this: unknown,
      input: Parameters<typeof fetch>[0],
    ) {
      if (this !== globalThis) throw new Error("Illegal invocation");
      return Promise.resolve(
        response(String(input).endsWith("/auth/login") ? tokens() : context()),
      );
    } as typeof fetch;
    const client = new ApiClient(strictFetch);
    await client.login(login);
    expect((await client.loadContext()).outlet.id).toBe(ids.outlet);
  });

  it("authenticates Managers by email and selects only a returned workspace", async () => {
    const challengeToken = "a".repeat(43),
      workspace = {
        tenantId: ids.tenant,
        tenantName: "Demo Kitchen",
        outletId: ids.outlet,
        outletName: "Demo outlet",
        challengeToken,
      };
    const fetcher = mock((path, options) => {
      if (path.endsWith("/manager/auth/login")) {
        expect(options.body).toBe(
          JSON.stringify({
            email: "test@example.com",
            password: "test-password",
          }),
        );
        return response({
          selectionRequired: true,
          workspaces: [
            workspace,
            { ...workspace, outletId: "10000000-0000-4000-8000-000000000005" },
          ],
        });
      }
      if (path.endsWith("/manager/auth/select-workspace")) {
        expect(options.body).toBe(
          JSON.stringify({
            challengeToken,
            tenantId: ids.tenant,
            outletId: ids.outlet,
          }),
        );
        return response(tokens());
      }
      return response(
        { error: { code: "NOT_FOUND", message: "Unexpected" } },
        404,
      );
    });
    const client = new ApiClient(fetcher);
    const result = await client.loginByEmail({
      email: "TEST@example.com",
      password: "test-password",
    });
    expect(result.selectionRequired).toBe(true);
    await client.selectWorkspace(ids.tenant, ids.outlet);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("loads only assigned kitchen data for a cook and never requests the menu", async () => {
    const paths: string[] = [];
    const fetcher = mock((path) => {
      paths.push(path);
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/context"))
        return response(context(["kitchen.read", "kitchen.bump"], true));
      if (path.endsWith("/kitchen/tickets")) return response([]);
      throw new Error("Unauthorized route requested");
    });
    const client = new ApiClient(fetcher);
    await client.login(login, "display-token");
    const workspace = await client.workspace();
    expect(workspace.deviceRequired).toBe(false);
    expect(paths).toEqual([
      "/api/v1/auth/login",
      "/api/v1/context",
      "/api/v1/kitchen/tickets",
    ]);
    expect(workspace.menu).toEqual([]);
    expect(fetcher.mock.calls[2]![1]!.headers).toMatchObject({
      "X-Device-Token": "display-token",
    });
  });
  it("reports enrollment requirements without repeatedly querying forbidden routes", async () => {
    const fetcher = mock((path) => {
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/context"))
        return response(context(["kitchen.read"], false));
      throw new Error("Should not fetch tickets or menu");
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    const workspace = await client.workspace();
    expect(workspace.deviceRequired).toBe(true);
    expect(workspace.tickets).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("loads a cashier workspace without querying the kitchen or management endpoints", async () => {
    const fetcher = mock((path) => {
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/context"))
        return response(context(["orders.read", "orders.write"]));
      if (path.endsWith("/menu/items")) return response([]);
      throw new Error("Unexpected route");
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    expect((await client.workspace()).tickets).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("can load a manager workspace without fetching kitchen-display tickets", async () => {
    const paths: string[] = [];
    const fetcher = mock((path) => {
      paths.push(path);
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/context"))
        return response(
          context([
            "orders.read",
            "orders.write",
            "kitchen.read",
            "devices.manage",
          ]),
        );
      if (path.endsWith("/menu/items")) return response([]);
      throw new Error("Kitchen-display route must not be requested");
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    const workspace = await client.workspace({ includeKitchen: false });
    expect(workspace.tickets).toEqual([]);
    expect(paths).toEqual([
      "/api/v1/auth/login",
      "/api/v1/context",
      "/api/v1/menu/items",
    ]);
  });
  it("coalesces concurrent refresh attempts and retries with the same command body key and authority epoch", async () => {
    const entered = deferred<void>(),
      release = deferred<void>();
    let rotations = 0,
      oldRequests = 0;
    const commands: RequestInit[] = [];
    const fetcher = mock(async (path, options) => {
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/context")) return response(context());
      if (path.endsWith("/auth/refresh")) {
        rotations++;
        entered.resolve();
        await release.promise;
        return response(tokens("two"));
      }
      commands.push(options);
      if (
        (options.headers as Record<string, string>).Authorization ===
        "Bearer access-one"
      ) {
        oldRequests++;
        return unauthorized();
      }
      return response({ ok: true });
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    await client.loadContext();
    const payload = { id: ids.device, quantity: 2 };
    const a = client.request("/orders", payload, "stable-key"),
      b = client.request("/orders", payload, "stable-key");
    await entered.promise;
    release.resolve();
    await Promise.all([a, b]);
    expect(rotations).toBe(1);
    expect(oldRequests).toBe(2);
    expect(commands).toHaveLength(4);
    for (const attempt of commands) {
      expect(attempt.body).toBe(JSON.stringify(payload));
      expect(attempt.headers).toMatchObject({
        "Idempotency-Key": "stable-key",
        "X-Authority-Epoch": "12",
      });
    }
  });
  it("does not retry authority conflicts or network timeouts as new mutations", async () => {
    let commandCalls = 0;
    const fetcher = mock((path) => {
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/context")) return response(context());
      commandCalls++;
      return response(
        { error: { code: "OUTLET_AUTHORITY_CHANGED", message: "Changed" } },
        409,
      );
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    await client.loadContext();
    await expect(
      client.request("/orders", {}, "same-key"),
    ).rejects.toMatchObject({ code: "OUTLET_AUTHORITY_CHANGED" });
    expect(commandCalls).toBe(1);
    fetcher.mockImplementationOnce(async () => {
      throw new Error("Network timeout");
    });
    await expect(client.request("/orders", {}, "same-key")).rejects.toThrow(
      "Network timeout",
    );
    expect(commandCalls).toBe(1);
  });
  it("blocks local mutations when the connected server is not the assigned writer", async () => {
    const fetcher = mock((path) =>
      response(
        path.endsWith("/auth/login") ? tokens() : context([], false, false),
      ),
    );
    const client = new ApiClient(fetcher);
    await client.login(login);
    await client.loadContext();
    await expect(client.request("/orders", {}, "key")).rejects.toMatchObject({
      code: "OUTLET_AUTHORITY_CHANGED",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("clears a rejected refresh session and asks the caller to sign in again", async () => {
    const lost = vi.fn();
    const fetcher = mock((path) =>
      path.endsWith("/auth/login") ? response(tokens()) : unauthorized(),
    );
    const client = new ApiClient(fetcher, lost);
    await client.login(login);
    lost.mockClear();
    await expect(client.request("/me")).rejects.toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalledTimes(1);
    await expect(client.request("/me")).rejects.toMatchObject({
      code: "NOT_AUTHORIZED",
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("handles 204 logout, omits revoked display credentials, and rejects late responses from the old session", async () => {
    const late = deferred<Response>();
    const fetcher = mock((path, options) => {
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/slow")) return late.promise;
      if (path.endsWith("/auth/logout")) {
        expect(options.headers).not.toHaveProperty("X-Device-Token");
        return response(undefined, 204);
      }
      return response(context());
    });
    const client = new ApiClient(fetcher);
    await client.login(login, "revoked-device");
    const pending = client.request("/slow");
    await client.logout();
    late.resolve(response({ old: true }));
    await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    await expect(client.request("/me")).rejects.toMatchObject({
      code: "NOT_AUTHORIZED",
    });
  });
  it("discards a refresh response that arrives after a new login", async () => {
    const entered = deferred<void>(),
      release = deferred<Response>();
    let logins = 0;
    const headers: string[] = [];
    const fetcher = mock((path, options) => {
      if (path.endsWith("/auth/login"))
        return response(tokens(++logins === 1 ? "one" : "new"));
      if (path.endsWith("/auth/refresh")) {
        entered.resolve();
        return release.promise;
      }
      const header = (options.headers as Record<string, string>).Authorization;
      headers.push(header ?? "");
      return header === "Bearer access-one"
        ? unauthorized()
        : response({ ok: true });
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    const pending = client.request("/me");
    await entered.promise;
    await client.login(login);
    release.resolve(response(tokens("stale")));
    await expect(pending).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    await client.request("/me");
    expect(headers.at(-1)).toBe("Bearer access-new");
  });
  it("clears local session state even when remote logout cannot be confirmed", async () => {
    const fetcher = mock((path) => {
      if (path.endsWith("/auth/login")) return response(tokens());
      throw new Error("Network offline");
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    await expect(client.logout()).rejects.toThrow("Network offline");
    await expect(client.request("/me")).rejects.toMatchObject({
      code: "NOT_AUTHORIZED",
    });
  });
  it("retries a lost pairing response with the same credential and operation ID", async () => {
    let claims = 0,
      paired = false;
    const attempts: RequestInit[] = [];
    const fetcher = mock((path, options) => {
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/context"))
        return response(context(["kitchen.read"], paired));
      if (path.endsWith("/kitchen/tickets")) return response([]);
      if (path.endsWith("/devices/pair")) {
        attempts.push(options);
        if (++claims === 1) throw new Error("Response lost");
        paired = true;
        return response({ id: ids.device }, 201);
      }
      throw new Error("Unexpected route");
    });
    const client = new ApiClient(fetcher);
    await client.login(login);
    await client.workspace();
    await expect(client.pair("pairing-code")).rejects.toThrow("Response lost");
    expect((await client.pair("pairing-code")).deviceRequired).toBe(false);
    expect(attempts[0]!.body).toBe(attempts[1]!.body);
    expect(
      (attempts[0]!.headers as Record<string, string>)["Idempotency-Key"],
    ).toBe((attempts[1]!.headers as Record<string, string>)["Idempotency-Key"]);
  });
  it("rotates outlet sessions and drops the previous outlet device binding", async () => {
    const next = "10000000-0000-4000-8000-000000000009";
    let switched = false;
    const paths: string[] = [];
    const headers: RequestInit[] = [];
    const fetcher = mock((path, options) => {
      paths.push(path);
      if (path.endsWith("/auth/login")) return response(tokens());
      if (path.endsWith("/auth/switch-outlet")) {
        switched = true;
        return response(tokens("new-outlet"));
      }
      headers.push(options);
      if (path.endsWith("/context")) {
        const value = context(["orders.read", "kitchen.read"], !switched);
        if (switched) {
          value.principal.outletId = next;
          value.outlet.id = next;
        }
        return response(value);
      }
      return response([]);
    });
    const client = new ApiClient(fetcher);
    await client.login(login, "old-device");
    await client.loadContext();
    const result = await client.switchOutlet(next, { includeKitchen: false });
    expect(result.context.outlet.id).toBe(next);
    expect(paths).not.toContain("/api/v1/kitchen/tickets");
    expect(headers.at(-1)!.headers).not.toHaveProperty("X-Device-Token");
  });
});

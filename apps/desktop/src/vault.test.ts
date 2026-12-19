import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DeviceVault } from "./vault.js";
import { DesktopController, apiOrigin } from "./controller.js";
import { desktopRequest } from "./protocol.js";
const id = "10000000-0000-4000-8000-000000000001";
it("persists only provider ciphertext, restores identity, and refuses unavailable encryption", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kdsfac-vault-")),
    path = join(dir, "display.enc");
  const bytes = Buffer.from("provider-owned-ciphertext"),
    secret = {
      apiOrigin: "https://api.example.test",
      tenantId: id,
      outletId: id,
      credential: "x".repeat(43),
    };
  let plaintext = "";
  const vault = new DeviceVault(path, {
    available: async () => true,
    encrypt: async (value) => {
      plaintext = value;
      return bytes;
    },
    decrypt: async (value) => {
      expect(value).toEqual(bytes);
      return { result: plaintext };
    },
  });
  try {
    expect(await vault.load()).toBe(null);
    await vault.save(secret);
    expect(await readFile(path)).toEqual(bytes);
    expect(await vault.load()).toEqual(secret);
    const unavailable = new DeviceVault(path, {
      available: async () => false,
      encrypt: async () => {
        throw new Error("must not encrypt");
      },
      decrypt: async () => {
        throw new Error("must not decrypt");
      },
    });
    await expect(unavailable.save(secret)).rejects.toThrow("unavailable");
    await expect(unavailable.load()).rejects.toThrow("unavailable");
    expect(await readFile(path)).toEqual(bytes);
    await vault.clear();
    expect(await vault.load()).toBe(null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it("accepts explicit secure/loopback origins and rejects credentials, paths and insecure remote APIs", () => {
  expect(apiOrigin("https://api.example.test")).toBe(
    "https://api.example.test",
  );
  expect(apiOrigin("http://127.0.0.1:4000")).toBe("http://127.0.0.1:4000");
  for (const url of [
    "http://remote.example.test",
    "https://user:password@api.example.test",
    "https://api.example.test/path",
    "file:///tmp/test",
    "https://api.example.test?q=secret",
  ])
    expect(() => apiOrigin(url)).toThrow();
});
it("allows typed kitchen actions but exposes no generic SQL, file or HTTP bridge", () => {
  expect(
    desktopRequest.safeParse({
      type: "kitchen",
      id,
      action: "bump",
      expectedVersion: 1,
    }).success,
  ).toBe(true);
  for (const input of [
    { type: "sql", query: "DELETE FROM operations" },
    { type: "fetch", url: "https://example.test" },
    { type: "status", path: "/tmp/private" },
    { type: "kitchen", id, action: "bump", expectedVersion: 0 },
  ])
    expect(desktopRequest.safeParse(input).success).toBe(false);
});

it("requires protected storage before contacting the activation endpoint", async () => {
  const paths: string[] = [];
  const vault = new DeviceVault("/unused-display.enc", {
    available: async () => false,
    encrypt: async () => {
      throw new Error("must not encrypt");
    },
    decrypt: async () => {
      throw new Error("must not decrypt");
    },
  });
  const controller = new DesktopController(
    "https://api.example.test",
    "/unused-journal",
    vault,
    { print: async () => {} },
    async (input) => {
      paths.push(new URL(String(input)).pathname);
      return new Response("{}");
    },
  );
  try {
    await expect(
      controller.execute({
        type: "activate",
        key: "x".repeat(43),
      }),
    ).rejects.toThrow("activation was not attempted");
    expect(paths).toEqual([]);
    expect(
      desktopRequest.safeParse({
        type: "login",
        input: {
          email: "cook@example.test",
          password: "password",
        },
      }).success,
    ).toBe(true);
    expect(
      desktopRequest.safeParse({
        type: "login",
        input: {
          tenantId: id,
          outletId: id,
          email: "cook@example.test",
          password: "password",
        },
      }).success,
    ).toBe(false);
  } finally {
    controller.close();
  }
});

it("stores the manager-issued outlet assignment and restores the activated login screen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kdsfac-activation-")),
    path = join(dir, "display.enc"),
    key = "x".repeat(43),
    expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  let plaintext = "";
  const provider = {
    available: async () => true,
    encrypt: async (value: string) => {
      plaintext = value;
      return Buffer.from("provider-owned-ciphertext");
    },
    decrypt: async () => ({ result: plaintext }),
  };
  const calls: string[] = [],
    fetcher: typeof fetch = async (input) => {
      const request = new URL(String(input));
      calls.push(request.pathname);
      return new Response(
        JSON.stringify({
          tenantId: id,
          outletId: id,
          deviceId: "10000000-0000-4000-8000-000000000003",
          displayName: "Grill desktop",
          expiresAt,
        }),
      );
    };
  const vault = new DeviceVault(path, provider),
    controller = new DesktopController(
      "https://api.example.test",
      dir,
      vault,
      { print: async () => {} },
      fetcher,
    );
  try {
    const state = await controller.execute({ type: "activate", key });
    expect(state.phase).toBe("login");
    expect(state.activation).toEqual({
      displayName: "Grill desktop",
      expiresAt,
    });
    expect(JSON.stringify(state)).not.toContain(key);
    expect(JSON.parse(plaintext)).toMatchObject({
      tenantId: id,
      outletId: id,
      credential: key,
      activationExpiresAt: expiresAt,
    });
    expect(calls).toEqual(["/api/v1/devices/activate"]);
    controller.close();

    const restored = new DesktopController(
      "https://api.example.test",
      dir,
      vault,
      { print: async () => {} },
      fetcher,
    );
    expect((await restored.execute({ type: "status" })).phase).toBe("login");
    restored.close();

    const expiredVault = new DeviceVault(join(dir, "expired.enc"), provider);
    await expiredVault.save({
      apiOrigin: "https://api.example.test",
      tenantId: id,
      outletId: id,
      credential: key,
      displayName: "Expired desktop",
      activationExpiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    const expiredController = new DesktopController(
      "https://api.example.test",
      dir,
      expiredVault,
      { print: async () => {} },
      fetcher,
    );
    expect((await expiredController.execute({ type: "status" })).phase).toBe(
      "expired",
    );
    expiredController.close();
  } finally {
    controller.close();
    await rm(dir, { recursive: true, force: true });
  }
});

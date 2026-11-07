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

it("checks protected storage before claiming a pairing code", async () => {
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
    async (input) => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      const value = path.endsWith("/auth/login")
        ? { accessToken: "access", refreshToken: "refresh", expiresIn: 900 }
        : {
            principal: {
              tenantId: id,
              outletId: id,
              actorId: id,
              permissions: ["kitchen.read"],
            },
            outlet: { id, name: "Kitchen" },
            authority: { nodeId: "cloud", epoch: 1, mode: "cloud_primary" },
            server: { nodeId: "cloud", role: "cloud", canWrite: true },
          };
      return new Response(JSON.stringify(value));
    },
  );
  try {
    expect(
      (
        await controller.execute({
          type: "login",
          input: {
            tenantId: id,
            outletId: id,
            email: "cook@example.test",
            password: "password",
          },
          credential: "",
          remember: false,
        })
      ).phase,
    ).toBe("pairing");
    await expect(
      controller.execute({
        type: "pair",
        code: "x".repeat(43),
        remember: true,
      }),
    ).rejects.toThrow("pairing was not attempted");
    expect(paths).toEqual(["/api/v1/auth/login", "/api/v1/context"]);
    expect(
      desktopRequest.safeParse({
        type: "pair",
        code: "x".repeat(43),
        remember: false,
      }).success,
    ).toBe(false);
  } finally {
    controller.close();
  }
});

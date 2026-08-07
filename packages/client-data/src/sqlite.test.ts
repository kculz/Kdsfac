import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { PendingOperation, SyncSnapshot } from "@kdsfac/contracts";
import { SqliteStore } from "./sqlite.js";
const scope = {
  tenantId: "tenant",
  outletId: "outlet",
  actorId: "actor",
  deviceId: "device",
};
const operation: PendingOperation = {
  operationId: "op",
  outletId: "outlet",
  deviceId: "device",
  authorityEpoch: 7,
  clientSequence: 1,
  type: "kitchen.item.bump",
  aggregateId: "item",
  expectedVersion: 1,
  payload: {},
  createdAt: "2026-11-08T00:00:00Z",
};
const snapshot = {
  cursor: "10",
  context: { principal: scope },
} as SyncSnapshot;
it("reopens a disk journal with immutable operations and conflicts, and commits snapshot/ack together", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kdsfac-sqlite-")),
    path = join(dir, "journal.sqlite");
  let store = new SqliteStore(path, scope);
  try {
    await store.transaction(async (tx) => {
      expect(await tx.nextSequence()).toBe(1);
      await tx.putOperation(operation);
      await tx.saveReceipt({
        protocolVersion: 1,
        operationId: "op",
        status: "needs_resolution",
        error: { code: "VERSION_CONFLICT", message: "Changed" },
      });
    });
    store.close();
    await Promise.resolve();
    store = new SqliteStore(path, scope);
    expect((await store.state()).receipts[0]!.status).toBe("needs_resolution");
    await expect(
      store.transaction((tx) =>
        tx.putOperation({ ...operation, expectedVersion: 99 }),
      ),
    ).rejects.toThrow();
    expect(await store.pending(1)).toEqual([operation]);
    await expect(
      store.transaction(async (tx) => {
        await tx.acknowledge("op");
        await tx.replaceSnapshot(snapshot);
        throw new Error("crash");
      }),
    ).rejects.toThrow("crash");
    expect(await store.cursor()).toBe(null);
    expect((await store.state()).receipts).toHaveLength(1);
    await store.transaction(async (tx) => {
      await tx.replaceSnapshot(snapshot);
      await tx.acknowledge("op");
    });
    expect(await store.cursor()).toBe("10");
    expect((await store.state()).operations).toEqual([]);
    expect((await store.state()).receipts).toEqual([]);
    expect(await store.transaction((tx) => tx.nextSequence())).toBe(2);
    expect(() => new SqliteStore(path, { ...scope, actorId: "other" })).toThrow(
      "another session",
    );
  } finally {
    store.close();
    await Promise.resolve();
    rmSync(dir, { recursive: true, force: true });
  }
});
it("rolls back allocation, foreign changes and foreign snapshots; serializes concurrent transactions", async () => {
  const store = new SqliteStore(":memory:", scope);
  try {
    await expect(
      store.transaction(async (tx) => {
        await tx.nextSequence();
        await tx.putOperation({ ...operation, outletId: "foreign" });
      }),
    ).rejects.toThrow("another outlet");
    const sequences = await Promise.all(
      Array.from({ length: 10 }, () =>
        store.transaction((tx) => tx.nextSequence()),
      ),
    );
    expect(sequences).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    await store.transaction((tx) => tx.replaceSnapshot(snapshot));
    await expect(
      store.transaction((tx) =>
        tx.replaceSnapshot({
          ...snapshot,
          cursor: "11",
          context: { principal: { ...scope, actorId: "foreign" } },
        } as SyncSnapshot),
      ),
    ).rejects.toThrow("another session");
    await expect(
      store.transaction((tx) => tx.applyChanges([], "9")),
    ).rejects.toThrow("backwards");
    await store.transaction((tx) => tx.applyChanges([], "999"));
    await expect(
      store.transaction((tx) => tx.replaceSnapshot(snapshot)),
    ).rejects.toThrow("Stale snapshot");
    await store.transaction((tx) => tx.replaceSnapshot(snapshot, true));
    expect(await store.cursor()).toBe("10");
  } finally {
    store.close();
  }
});

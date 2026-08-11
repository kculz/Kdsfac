import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import ts from "typescript";
import { expect, it } from "vitest";

it("upgrades legacy journals, persists snapshots/conflicts, rolls back transactions and isolates scopes in Chrome", async () => {
  const browser = await chromium.launch(
    process.env.BROWSER_EXECUTABLE
      ? { executablePath: process.env.BROWSER_EXECUTABLE }
      : { channel: "chrome" },
  );
  try {
    const page = await browser.newPage();
    await page.route("http://sync.test/**", (route) =>
      route.fulfill({
        body: "<!doctype html><title>Storage acceptance</title>",
        contentType: "text/html",
      }),
    );
    await page.goto("http://sync.test/");
    const source = await readFile(
      new URL("../../packages/client-data/src/indexeddb.ts", import.meta.url),
      "utf8",
    );
    const compiled = ts
      .transpileModule(source, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      })
      .outputText.replace(
        "export class IndexedDbStore",
        "globalThis.IndexedDbStore = class IndexedDbStore",
      );
    await page.addScriptTag({ content: compiled });
    const results = await page.evaluate<Record<string, unknown>>(`(async () => {
      const scope = { tenantId: 'tenant', outletId: 'outlet', actorId: 'actor', deviceId: 'device' };
      const op = { operationId: 'op', outletId: 'outlet', deviceId: 'device', authorityEpoch: 1,
        clientSequence: 1, createdAt: '2026-11-08T00:00:00Z', type: 'kitchen.item.bump',
        aggregateId: 'item', expectedVersion: 1, payload: {} };
      const legacy = await new Promise((resolve, reject) => {
        const opening = indexedDB.open('kdsfac-sync-v1:' + JSON.stringify([scope.tenantId,scope.outletId,scope.actorId,scope.deviceId]), 1);
        opening.onupgradeneeded = () => {
          const operations = opening.result.createObjectStore('operations', {keyPath: 'operationId'});
          operations.createIndex('sequence', 'clientSequence', {unique: true});
          operations.add(op);
          opening.result.createObjectStore('changes', {keyPath: 'cursor'});
          opening.result.createObjectStore('metadata');
        };
        opening.onsuccess = () => resolve(opening.result); opening.onerror = () => reject(opening.error);
      });
      legacy.close();
      let store = await IndexedDbStore.open(scope);
      store.close();
      store = await IndexedDbStore.open(scope);
      const reopened = await store.pending(10);
      const sequence = await store.transaction(tx => tx.nextSequence());
      try { await store.transaction(async tx => {
        const seq = await tx.nextSequence();
        await tx.putOperation({...op, operationId: 'rollback-operation', clientSequence: seq});
        throw new Error('rollback allocation');
      }); } catch {}
      const sequenceAfterRollback = await store.transaction(tx => tx.nextSequence());

      let duplicateRejected = false;
      try { await store.transaction(tx => tx.putOperation({...op, expectedVersion: 99})); }
      catch { duplicateRejected = true; }
      const unchanged = await store.pending(10);
      try { await store.transaction(async tx => {
        await tx.acknowledge('op');
        await tx.applyChanges([], '7');
        throw new Error('crash before commit');
      }); } catch {}
      const rolledBack = { pending: (await store.pending(10)).length, cursor: await store.cursor() };
      const event = { tenantId: 'tenant', outletId: 'outlet' };
      await store.transaction(tx => tx.applyChanges([{cursor: '8', event}], '8'));
      let scopeRejected = false;
      try { await store.transaction(tx => tx.applyChanges([{cursor: '9', event: {...event, outletId: 'foreign'}}], '9')); }
      catch { scopeRejected = true; }
      let backwardsRejected = false;
      try { await store.transaction(tx => tx.applyChanges([], '6')); }
      catch { backwardsRejected = true; }
      const cursor = await store.cursor();
      const snapshot = { protocolVersion: 1, cursor: '10', context: { principal: scope }, menu: [], tickets: [], orders: [], recentOrders: [] };
      await store.transaction(async tx => {
        await tx.replaceSnapshot(snapshot);
        await tx.saveReceipt({ protocolVersion: 1, operationId: 'op', status: 'needs_resolution', error: {code: 'VERSION_CONFLICT', message: 'Changed elsewhere'} });
      });
      store.close(); store = await IndexedDbStore.open(scope);
      const restoredState = await store.state();
      let foreignSnapshotRejected = false;
      try { await store.transaction(async tx => {
        await tx.acknowledge('op');
        await tx.replaceSnapshot({...snapshot, cursor: '11', context: {principal: {...scope, actorId: 'foreign'}}});
      }); } catch { foreignSnapshotRejected = true; }
      const afterForeign = await store.state();
      await store.transaction(tx => tx.applyChanges([], '999'));
      let staleSnapshotRejected = false;
      try { await store.transaction(tx => tx.replaceSnapshot(snapshot)); } catch { staleSnapshotRejected = true; }
      await store.transaction(tx => tx.replaceSnapshot(snapshot, true));
      const recovered = await store.state();

      const other = await IndexedDbStore.open({...scope, actorId: 'other'});
      const isolated = { pending: await other.pending(10), cursor: await other.cursor() };
      await store.transaction(tx => tx.acknowledge('op'));
      store.close();
      store = await IndexedDbStore.open(scope);
      const acknowledged = await store.pending(10);
      store.close(); other.close();
      return { reopened, duplicateRejected, unchanged, rolledBack, scopeRejected, backwardsRejected, cursor, isolated, acknowledged, sequence, sequenceAfterRollback, restoredState, foreignSnapshotRejected, afterForeign, staleSnapshotRejected, recovered };
    })()`);
    expect(results.reopened).toHaveLength(1);
    expect(results.duplicateRejected).toBe(true);
    expect(results.unchanged).toEqual(results.reopened);
    expect(results.rolledBack).toEqual({ pending: 1, cursor: null });
    expect(results.scopeRejected).toBe(true);
    expect(results.backwardsRejected).toBe(true);
    expect(results.cursor).toBe("8");
    expect(results.isolated).toEqual({ pending: [], cursor: null });
    expect(results.acknowledged).toEqual([]);
    expect(results.sequence).toBe(2);
    expect(results.sequenceAfterRollback).toBe(3);
    expect(results.restoredState).toMatchObject({
      snapshot: { cursor: "10" },
      operations: [{ operationId: "op" }],
      receipts: [{ status: "needs_resolution" }],
    });
    expect(results.foreignSnapshotRejected).toBe(true);
    expect(results.afterForeign).toEqual(results.restoredState);
    expect(results.staleSnapshotRejected).toBe(true);
    expect(results.recovered).toEqual(results.restoredState);
  } finally {
    await browser.close();
  }
}, 30000);

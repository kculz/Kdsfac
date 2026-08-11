import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { chromium, type Page, type BrowserContext } from "playwright-core";
import type { Database } from "../../packages/database/src/index.js";
import { seedIds } from "../../packages/database/src/seed.js";
import type {
  PendingOperation,
  SyncReceipt,
} from "../../packages/contracts/src/index.js";

export async function durableChecks(options: {
  webUrl: string;
  apiUrl: string;
  db: Database;
  password: string;
  credential: string;
  artifactDir: string;
  step: (name: string, work: () => Promise<void>) => Promise<void>;
}) {
  const { webUrl, apiUrl, db, password, credential, artifactDir, step } =
    options;
  const [device] = await db.rows(
    "SELECT id FROM devices WHERE name='Browser test display'",
  );
  const name = `kdsfac-sync-v1:${JSON.stringify([seedIds.tenant, seedIds.outlet, seedIds.user, device!.id])}`;
  const profile = await mkdtemp(join(tmpdir(), "kdsfac-durable-"));
  let context: BrowserContext | undefined, page: Page;
  const errors: string[] = [];
  const open = async () => {
    context = await chromium.launchPersistentContext(profile, {
      headless: true,
      ...(process.env.BROWSER_EXECUTABLE
        ? { executablePath: process.env.BROWSER_EXECUTABLE }
        : { channel: "chrome" }),
      viewport: { width: 1440, height: 1100 },
    });
    page = context.pages()[0] ?? (await context.newPage());
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(webUrl, { timeout: 60000 });
  };
  const login = async (email = "owner@kdsfac.local", display = credential) => {
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    if (display)
      await page
        .getByLabel("Display credential (kitchen staff)", { exact: true })
        .fill(display);
    await page
      .getByRole("button", { name: "Connect to kitchen →", exact: true })
      .click();
    await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    if (display) await panel().waitFor();
  };
  const panel = () =>
    page.getByRole("region", { name: "Display synchronization" });
  const idle = () => panel().getByText("0 pending", { exact: true }).waitFor();
  const state = () =>
    page.evaluate(async (name) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open(name);
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
      });
      const tx = database.transaction(["operations", "receipts", "metadata"]);
      const values = await Promise.all(
        [
          tx.objectStore("operations").index("sequence").getAll(),
          tx.objectStore("receipts").getAll(),
          tx.objectStore("metadata").get("cursor"),
          tx.objectStore("metadata").get("snapshot"),
        ].map(
          (request) =>
            new Promise<any>((resolve, reject) => {
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            }),
        ),
      );
      const [operations, receipts, cursor, snapshot] = values;
      database.close();
      return {
        operations: operations as PendingOperation[],
        receipts: receipts as SyncReceipt[],
        cursor: cursor as string,
        snapshot,
      };
    }, name);
  const boardItem = (orderId: string) =>
    page
      .locator("section")
      .filter({
        has: page.getByRole("heading", { name: "Kitchen board", exact: true }),
      })
      .locator("article")
      .filter({ hasText: `#${orderId.slice(0, 8)}` });
  let orderId = "",
    itemId = "";
  const authentication = await fetch(`${apiUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      email: "owner@kdsfac.local",
      password,
    }),
  });
  assert(authentication.ok);
  const { accessToken } = (await authentication.json()) as {
    accessToken: string;
  };
  const serverCommand = async (path: string, body: unknown) => {
    const response = await fetch(`${apiUrl}/api/v1${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
        "Idempotency-Key": randomUUID(),
        "X-Authority-Epoch": "1",
      },
      body: JSON.stringify(body),
    });
    assert(response.ok, `Server command ${path}: ${response.status}`);
    return response.json();
  };
  try {
    await open();
    await login();
    await idle();
    await step(
      "offline drafts survive a real browser restart and synchronize exactly once after reauthentication",
      async () => {
        await context!.setOffline(true);
        await page
          .locator("article")
          .filter({
            has: page.getByRole("heading", {
              name: "Flame grilled chicken",
              exact: true,
            }),
          })
          .getByRole("button", { name: "Add to order", exact: true })
          .click();
        await page.getByLabel("Quantity 1", { exact: true }).fill("2");
        await page
          .getByLabel("Notes 1", { exact: true })
          .fill("Durable offline order");
        await page
          .getByRole("button", { name: "Save draft", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Change queued on this display" })
          .waitFor();
        const before = await state();
        assert.equal(before.operations.length, 1);
        orderId = before.operations[0]!.aggregateId;
        assert(!JSON.stringify(before).includes(credential));
        assert.equal(await page.evaluate(() => localStorage.length), 0);
        await context!.close();
        context = undefined;
        await open();
        // Keep the queue offline while allowing login and live authorization.
        await context!.route("**/api/v1/sync/push", (route) =>
          route.abort("failed"),
        );
        await login();
        await panel().getByText("1 pending", { exact: true }).waitFor();
        const after = await state();
        assert.deepEqual(after.operations, before.operations);
        await page
          .getByLabel("Saved order", { exact: true })
          .selectOption({ value: orderId });
        await page
          .getByRole("button", { name: "Open draft", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Saved draft loaded" })
          .waitFor();
        assert.equal(
          await page.getByLabel("Notes 1", { exact: true }).inputValue(),
          "Durable offline order",
        );
        await context!.unroute("**/api/v1/sync/push");
        await panel()
          .getByRole("button", { name: "Sync now", exact: true })
          .click();
        await idle();
        const [count] = await db.rows(
          "SELECT count(*)::int AS n FROM orders WHERE id=:id",
          { id: orderId },
        );
        assert.equal(count!.n, 1);
        await page
          .getByRole("button", { name: "Submit order", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Order submitted to kitchen" })
          .waitFor();
        const [item] = await db.rows(
          "SELECT ki.id FROM kitchen_ticket_items ki JOIN kitchen_tickets k ON k.id=ki.ticket_id WHERE k.order_id=:id",
          { id: orderId },
        );
        itemId = item!.id;
        await boardItem(orderId)
          .getByRole("button", { name: "Start preparing", exact: true })
          .waitFor();
      },
    );
    await step(
      "a committed kitchen command with a lost response replays the same operation once",
      async () => {
        await context!.route("**/api/v1/sync/push", async (route) => {
          const body = route.request().postDataJSON() as {
            operation: PendingOperation;
          };
          if (
            body.operation.type !== "kitchen.item.start" ||
            body.operation.aggregateId !== itemId
          )
            return route.continue();
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          await context!.setOffline(true);
          await route.abort("failed");
        });
        await boardItem(orderId)
          .getByRole("button", { name: "Start preparing", exact: true })
          .click();
        await panel().getByText("1 pending", { exact: true }).waitFor();
        const before = await state();
        assert.equal(before.operations[0]!.type, "kitchen.item.start");
        await context!.unroute("**/api/v1/sync/push");
        await context!.setOffline(false);
        await panel()
          .getByRole("button", { name: "Sync now", exact: true })
          .click();
        await idle();
        const [count] = await db.rows(
          "SELECT count(*)::int AS n FROM entity_changes WHERE event_json->>'type'='ticket.item_started' AND event_json->>'aggregateId'=:id",
          { id: itemId },
        );
        assert.equal(count!.n, 1);
        const [receipt] = await db.rows(
          "SELECT count(*)::int AS n FROM client_operations WHERE id=:id",
          { id: before.operations[0]!.operationId },
        );
        assert.equal(receipt!.n, 1);
      },
    );
    await step(
      "conflicts persist across reload, cursor recovery preserves them, and explicit removal restores the server view",
      async () => {
        await context!.setOffline(true);
        await boardItem(orderId)
          .getByRole("button", { name: "Bump item", exact: true })
          .click();
        await panel().getByText("1 pending", { exact: true }).waitFor();
        const original = (await state()).operations[0]!;
        await serverCommand(`/kitchen/items/${itemId}/bump`, {
          expectedVersion: 2,
        });
        await context!.setOffline(false);
        await panel().locator('[data-error-code="VERSION_CONFLICT"]').waitFor();
        await page.reload({ timeout: 60000 });
        await login();
        await panel().locator('[data-error-code="VERSION_CONFLICT"]').waitFor();
        assert.deepEqual((await state()).operations[0], original);
        await page.evaluate(async (name) => {
          const database = await new Promise<IDBDatabase>((resolve) => {
            const opening = indexedDB.open(name);
            opening.onsuccess = () => resolve(opening.result);
          });
          await new Promise<void>((resolve, reject) => {
            const tx = database.transaction("metadata", "readwrite");
            tx.objectStore("metadata").put("9223372036854775807", "cursor");
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
          database.close();
        }, name);
        await panel()
          .getByRole("button", { name: "Sync now", exact: true })
          .click();
        await panel()
          .getByRole("button", { name: "Sync now", exact: true })
          .waitFor({ state: "visible" });
        // Poll until recovery committed, without changing workflow assertion timeouts.
        await page.waitForFunction(async (name) => {
          const db = await new Promise<IDBDatabase>((resolve) => {
            const opening = indexedDB.open(name);
            opening.onsuccess = () => resolve(opening.result);
          });
          const cursor = await new Promise((resolve) => {
            const reading = db
              .transaction("metadata")
              .objectStore("metadata")
              .get("cursor");
            reading.onsuccess = () => resolve(reading.result);
          });
          db.close();
          return cursor !== "9223372036854775807";
        }, name);
        assert.deepEqual((await state()).operations[0], original);
        await panel()
          .getByRole("button", { name: "Retry original command", exact: true })
          .click();
        await panel().locator('[data-error-code="VERSION_CONFLICT"]').waitFor();
        assert.deepEqual((await state()).operations[0], original);
        await panel()
          .getByRole("button", { name: "Reload server view", exact: true })
          .click();
        await panel().locator('[data-error-code="VERSION_CONFLICT"]').waitFor();
        await page.screenshot({
          path: artifactDir + "durable-conflict.png",
          fullPage: true,
        });
        await page.setViewportSize({ width: 390, height: 844 });
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
          "Durable console overflows mobile viewport",
        );
        await page.screenshot({
          path: artifactDir + "durable-mobile.png",
          fullPage: true,
        });
        await page.setViewportSize({ width: 1440, height: 1100 });

        await panel()
          .getByRole("button", { name: "Remove from local queue", exact: true })
          .click();
        await idle();
        const [item] = await db.rows(
          "SELECT status,version FROM kitchen_ticket_items WHERE id=:id",
          { id: itemId },
        );
        assert.equal(item!.status, "bumped");
        assert.equal(item!.version, 3);
      },
    );
    await step(
      "revocation blocks queued work and cached privileges do not survive reauthentication",
      async () => {
        await context!.setOffline(true);
        await boardItem(orderId)
          .getByRole("button", { name: "Recall item", exact: true })
          .click();
        await panel().getByText("1 pending", { exact: true }).waitFor();
        const queued = (await state()).operations[0]!;
        await serverCommand(`/devices/${device!.id}/revoke`, {
          expectedVersion: 1,
          reason: "Offline acceptance revocation",
        });
        await context!.setOffline(false);
        await page
          .getByRole("button", { name: "Connect to kitchen →", exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole("heading", { name: "Order counter", exact: true })
            .count(),
          0,
        );
        const requested: string[] = [];
        page.on("request", (request) =>
          requested.push(new URL(request.url()).pathname),
        );
        await login("cook@kdsfac.test", "");
        await page
          .getByText(
            "This kitchen account needs an enrolled display credential.",
            { exact: false },
          )
          .waitFor();
        assert.equal(await panel().count(), 0);
        assert.equal(
          await page
            .getByRole("heading", { name: "Order counter", exact: true })
            .count(),
          0,
        );
        assert(!requested.includes("/api/v1/orders"));
        assert(!requested.includes("/api/v1/menu/items"));
        const [item] = await db.rows(
          "SELECT status,version FROM kitchen_ticket_items WHERE id=:id",
          { id: itemId },
        );
        assert.equal(item!.status, "bumped");
        assert.equal(item!.version, 3);
        assert.deepEqual((await state()).operations[0], queued);
      },
    );
    assert.deepEqual(errors, []);
  } catch (error) {
    await page!
      .screenshot({ path: artifactDir + "durable-failure.png", fullPage: true })
      .catch(() => {});
    throw error;
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

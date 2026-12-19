import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readdir, rm, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  _electron as electron,
  type ElectronApplication,
  type Page,
} from "playwright-core";
import { Database } from "../../packages/database/src/index.js";
import { seed, seedIds } from "../../packages/database/src/seed.js";
import { createApp } from "../../apps/api/src/http/app.js";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw new Error("Use a disposable TEST_DATABASE_URL ending in _test");
const admin = new Database(url),
  schema = "desktop_" + randomUUID().replaceAll("-", ""),
  scoped = new URL(url);
scoped.searchParams.set("options", `-c search_path=${schema}`);
const db = new Database(scoped.toString()),
  password = "desktop-runtime-test-password",
  credential = randomBytes(32).toString("base64url");
const profile = await mkdtemp(join(tmpdir(), "kdsfac-desktop-"));
const desktop = fileURLToPath(new URL("../../apps/desktop/", import.meta.url));
let offline = false,
  application: ElectronApplication | undefined,
  page: Page | undefined,
  created = false;
const errors: string[] = [];
const { app } = createApp(db, {
  nodeId: "cloud-local",
  role: "cloud",
  origin: "http://localhost",
});
const server = createServer((req, res) => {
  if (offline) {
    req.socket.destroy();
    return;
  }
  app(req, res);
});
try {
  await admin.exec(`CREATE SCHEMA ${schema}`);
  created = true;
  await db.migrate();
  await seed(db, password);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const api = `http://127.0.0.1:${address.port}`;
  const session = await fetch(api + "/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tenantId: seedIds.tenant,
      outletId: seedIds.outlet,
      email: "owner@kdsfac.local",
      password,
    }),
  });
  assert.equal(session.status, 200);
  const tokens = (await session.json()) as { accessToken: string };
  const post = async (path: string, body: unknown) => {
    const result = await fetch(api + "/api/v1" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.accessToken}`,
        "Idempotency-Key": randomUUID(),
        "X-Authority-Epoch": "1",
      },
      body: JSON.stringify(body),
    });
    assert(result.ok, `Command ${path}: ${result.status}`);
    return result.json();
  };
  await post("/devices/activation-keys", {
    name: "Desktop runtime display",
    stationIds: [seedIds.station],
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    key: credential,
  });
  const orderId = randomUUID();
  await post("/orders", {
    id: orderId,
    type: "takeaway",
    paymentPolicy: "pay_later",
    items: [
      {
        id: randomUUID(),
        menuItemId: seedIds.menu,
        quantity: 1,
        notes: "<img src=x onerror=alert(1)>",
      },
    ],
  });
  await post(`/orders/${orderId}/submit`, { expectedVersion: 1 });
  const launch = async () => {
    const env = {
      ...process.env,
      KDSFAC_API_URL: api,
      KDSFAC_DATA_DIR: profile,
      KDSFAC_TEST_MODE: "1",
    };
    delete process.env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RUN_AS_NODE;
    application = await electron.launch({
      args: [desktop],
      env: env as Record<string, string>,
      timeout: 60000,
    });
    const versions = await application.evaluate(() => process.versions);
    console.log(
      `Desktop runtime: Electron ${versions.electron}, Node ${versions.node}`,
    );
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page!.locator("h1").first().waitFor();
  };
  const activate = async () => {
    await page!.getByLabel("Activation key", { exact: true }).fill(credential);
    await page!
      .getByRole("button", { name: "Activate desktop", exact: true })
      .click();
    await page!
      .getByRole("heading", { name: "Sign in to KDSFAC", exact: true })
      .waitFor();
  };
  const login = async (expectBoard = true) => {
    await page!.getByLabel("Email", { exact: true }).fill("owner@kdsfac.local");
    const passwordInput = page!.getByLabel("Password", { exact: true });
    await passwordInput.fill(password);
    if (expectBoard) {
      await page!.getByRole("button", { name: "Show password" }).click();
      assert.equal(await passwordInput.getAttribute("type"), "text");
      await page!.getByRole("button", { name: "Hide password" }).click();
      assert.equal(await passwordInput.getAttribute("type"), "password");
    }
    await page!.getByRole("button", { name: "Sign in", exact: true }).click();
    if (expectBoard)
      await page!
        .getByRole("heading", {
          name: "Harare Demo · Kitchen board",
          exact: true,
        })
        .waitFor();
  };
  await launch();
  assert.equal(
    await page!.evaluate("typeof require + ':' + typeof process"),
    "undefined:undefined",
  );
  assert.deepEqual(await page!.evaluate("Object.keys(window.kdsfac)"), [
    "invoke",
  ]);
  await activate();
  const activationResponse = await fetch(api + "/api/v1/devices/activate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: credential }),
  });
  assert.equal(activationResponse.status, 200);
  const activation = (await activationResponse.json()) as { deviceId: string };
  assert.equal(
    await page!.evaluate(
      "window.kdsfac.invoke({type:'sql',query:'DELETE FROM operations'}).then(result=>result.ok)",
    ),
    false,
  );
  await login();
  await page!
    .getByRole("button", { name: "Start preparing", exact: true })
    .click();
  await page!.getByRole("button", { name: "Bump item", exact: true }).waitFor();
  assert.equal(await page!.locator("article img").count(), 0);
  assert.equal(
    await page!.evaluate(
      `window.kdsfac.invoke({type:'status'}).then(value=>JSON.stringify(value).includes(${JSON.stringify(credential)}))`,
    ),
    false,
  );
  await mkdir(new URL("../../artifacts/desktop/", import.meta.url), {
    recursive: true,
  });
  await page!.screenshot({
    path: fileURLToPath(
      new URL("../../artifacts/desktop/kitchen.png", import.meta.url),
    ),
    fullPage: true,
  });
  console.log(
    "PASS bundled local screen, isolated bridge, escaped notes and authenticated preparation",
  );
  offline = true;
  await page!.getByRole("button", { name: "Bump item", exact: true }).click();
  await page!
    .getByText("Offline · changes saved on this display · 1 pending", {
      exact: true,
    })
    .waitFor();
  const files = (await readdir(join(profile, "journals"))).filter((file) =>
    file.endsWith(".sqlite"),
  );
  assert.equal(files.length, 1);
  const journal = join(profile, "journals", files[0]!);
  const pending = () => {
    const sqlite = new DatabaseSync(journal, { readOnly: true });
    try {
      return sqlite
        .prepare("SELECT document FROM operations ORDER BY sequence")
        .all()
        .map((row) => JSON.parse(String(row.document)));
    } finally {
      sqlite.close();
    }
  };
  const before = pending();
  assert.equal(before.length, 1);
  assert.equal(before[0].authorityEpoch, 1);
  const activationCiphertext = await readFile(join(profile, "display.enc"));
  assert.equal(activationCiphertext.includes(Buffer.from(credential)), false);
  await application!.close();
  application = undefined;
  await launch(); // API remains unavailable; all renderer assets load locally.
  assert.deepEqual(pending(), before);
  console.log(
    "PASS offline desktop restart loads its bundled screen and retains the SQLite journal",
  );
  offline = false;
  await login();
  await page!.getByText("Connected · 0 pending", { exact: true }).waitFor();
  await page!.getByRole("button", { name: "Recall item", exact: true }).click();
  await page!
    .getByRole("button", { name: "Start preparing", exact: true })
    .waitFor();
  const [receipt] = await db.rows(
    "SELECT count(*)::int AS n FROM client_operations WHERE id=:id",
    { id: before[0].operationId },
  );
  assert.equal(receipt!.n, 1);
  const [bumps] = await db.rows(
    "SELECT count(*)::int AS n FROM entity_changes WHERE event_json->>'type'='ticket.item_bumped'",
  );
  assert.equal(bumps!.n, 1);
  assert.equal(pending().length, 0);
  await page!.getByRole("button", { name: "Sign out", exact: true }).click();
  await page!.getByRole("heading", { name: "Sign in to KDSFAC" }).waitFor();
  assert.equal(
    await page!.getByLabel("Password", { exact: true }).inputValue(),
    "",
  );
  await db.exec(
    "UPDATE devices SET activation_expires_at=now()-interval '1 second' WHERE id=:device;UPDATE device_activations SET expires_at=now()-interval '1 second' WHERE device_id=:device",
    { device: activation.deviceId },
  );
  await login(false);
  await page!
    .getByRole("heading", { name: "Desktop activation expired", exact: true })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS same-device replay applies once, recall works and logout clears renderer access",
  );
} catch (error) {
  if (page) {
    console.error(
      "Desktop status:",
      await page
        .getByRole("status")
        .allTextContents()
        .catch(() => []),
    );
    await page
      .screenshot({
        path: fileURLToPath(
          new URL("../../artifacts/desktop-failure.png", import.meta.url),
        ),
        fullPage: true,
      })
      .catch(() => {});
  }
  throw error;
} finally {
  await application?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.close();
  if (created) await admin.exec(`DROP SCHEMA ${schema} CASCADE`);
  await admin.close();
  await rm(profile, { recursive: true, force: true });
}

import { durableChecks } from "./durable-console.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { Database } from "../../packages/database/src/index.js";
import { seed, seedIds } from "../../packages/database/src/seed.js";
import {
  hashPassword,
  hashToken,
} from "../../packages/database/src/password.js";
import { createApp } from "../../apps/api/src/http/app.js";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw new Error(
    "TEST_DATABASE_URL must name a disposable database ending in _test",
  );
const admin = new Database(url),
  schema = "browser_" + randomUUID().replaceAll("-", ""),
  scopedUrl = new URL(url);
scopedUrl.searchParams.set("options", `-c search_path=${schema}`);
const db = new Database(scopedUrl.toString()),
  password = "browser-phase1a-password",
  credential = randomBytes(32).toString("base64url");
let browser: Browser | undefined,
  vite: ViteDevServer | undefined,
  api: Server | undefined,
  schemaCreated = false,
  checks = 0;
const artifactDir = fileURLToPath(
  new URL("../../artifacts/e2e/", import.meta.url),
);
async function step(name: string, work: () => Promise<void>) {
  await work();
  checks++;
  console.log(`PASS ${name}`);
}
async function login(page: Page, email: string, deviceToken = "") {
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  if (deviceToken)
    await page
      .getByLabel("Display credential (kitchen staff)", { exact: true })
      .fill(deviceToken);
  await page
    .getByRole("button", { name: "Connect to kitchen →", exact: true })
    .click();
  await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
}
try {
  await admin.exec(`CREATE SCHEMA ${schema}`);
  schemaCreated = true;
  await db.migrate();
  await seed(db, password);
  for (const [email, permissions] of [
    ["cook@kdsfac.test", ["kitchen.read", "kitchen.start", "kitchen.bump"]],
    ["cashier@kdsfac.test", ["orders.read", "orders.write"]],
  ] as const) {
    const user = randomUUID(),
      role = randomUUID();
    await db.exec(
      "INSERT INTO users(id,tenant_id,email,password_hash) VALUES (:user,:tenant,:email,:password);INSERT INTO roles(id,tenant_id,name) VALUES (:role,:tenant,:email);INSERT INTO user_outlet_roles VALUES (:tenant,:outlet,:user,:role)",
      {
        user,
        role,
        tenant: seedIds.tenant,
        outlet: seedIds.outlet,
        email,
        password: hashPassword(password),
      },
    );
    for (const permission of permissions)
      await db.exec(
        "INSERT INTO role_permissions VALUES (:tenant,:role,:permission)",
        { tenant: seedIds.tenant, role, permission },
      );
  }
  const device = randomUUID();
  await db.exec(
    "INSERT INTO devices(id,tenant_id,outlet_id,name,credential_hash) VALUES (:device,:tenant,:outlet,'Browser test display',:hash);INSERT INTO device_station_assignments VALUES (:tenant,:outlet,:device,:station)",
    {
      device,
      tenant: seedIds.tenant,
      outlet: seedIds.outlet,
      station: seedIds.station,
      hash: hashToken(credential),
    },
  );
  const { app } = createApp(db, {
    nodeId: "cloud-local",
    role: "cloud",
    origin: "http://localhost",
  });
  api = createServer(app);
  await new Promise<void>((resolve) => api!.listen(0, "127.0.0.1", resolve));
  const address = api.address();
  assert(address && typeof address !== "string");
  const apiUrl = `http://127.0.0.1:${address.port}`,
    webRoot = fileURLToPath(new URL("../../apps/web/", import.meta.url));
  vite = await createViteServer({
    root: webRoot,
    configFile: webRoot + "vite.config.ts",
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: true,
      proxy: { "/api": apiUrl },
    },
  });
  await vite.listen();
  const webAddress = vite.httpServer!.address();
  assert(webAddress && typeof webAddress !== "string");
  const webUrl = `http://127.0.0.1:${webAddress.port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.BROWSER_EXECUTABLE
      ? { executablePath: process.env.BROWSER_EXECUTABLE }
      : { channel: "chrome" }),
  });
  const context = await browser.newContext({
      viewport: { width: 1440, height: 1100 },
    }),
    page = await context.newPage(),
    pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !/Failed to load resource:.*401/.test(message.text())
    )
      pageErrors.push(message.text());
  });
  await mkdir(artifactDir, { recursive: true });
  page.setDefaultTimeout(10000);
  // A cold Vite module graph can exceed the workflow assertion deadline on
  // constrained hosts. Give initial navigation its own startup budget.
  await page.goto(webUrl, { timeout: 60000 });
  await page
    .getByRole("button", { name: "Connect to kitchen →", exact: true })
    .waitFor();
  console.log(
    "Observed login form:",
    await page.locator("form").ariaSnapshot(),
  );
  if (process.env.E2E_DURABLE_ONLY !== "1") {
    await step(
      "manager signs in and completes create → start → bump → recall",
      async () => {
        await login(page, "owner@kdsfac.local");
        await page
          .getByRole("heading", { name: "Order counter", exact: true })
          .waitFor();
        await page
          .getByRole("heading", { name: "Registered displays", exact: true })
          .waitFor();
        await page
          .getByRole("button", { name: "Add to order", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Save draft", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Submit order", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Start preparing", exact: true })
          .waitFor();
        await page
          .getByRole("button", { name: "Start preparing", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Preparation started" })
          .waitFor();
        await page
          .getByRole("button", { name: "Bump item", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Recall item", exact: true })
          .waitFor();
        await page
          .getByRole("button", { name: "Recall item", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Start preparing", exact: true })
          .waitFor();
        await page.screenshot({
          path: artifactDir + "manager.png",
          fullPage: true,
        });
      },
    );
    await step(
      "an expired browser access token refreshes automatically",
      async () => {
        const refreshed = page.waitForResponse(
          (r) => r.url().endsWith("/api/v1/auth/refresh") && r.status() === 200,
        );
        await db.exec(
          "UPDATE refresh_sessions SET access_expires_at=now()-interval '1 second' WHERE user_id=:user AND revoked_at IS NULL",
          { user: seedIds.user },
        );
        await refreshed;
        assert(
          await page
            .getByRole("button", { name: "Sign out", exact: true })
            .isVisible(),
        );
      },
    );
    await step(
      "a different authority makes online mutation controls read-only",
      async () => {
        try {
          await db.exec(
            "UPDATE outlet_authorities SET authority_node_id='other-node',authority_epoch=12 WHERE outlet_id=:id",
            { id: seedIds.outlet },
          );
          await page
            .getByText(
              "Read-only · this server is not the assigned authority",
              {
                exact: true,
              },
            )
            .waitFor();
          assert.equal(
            await page
              .getByRole("button", { name: "Add to order", exact: true })
              .isEnabled(),
            false,
          );
          assert.equal(
            await page
              .getByRole("button", { name: "Start preparing", exact: true })
              .isEnabled(),
            false,
          );
        } finally {
          await db.exec(
            "UPDATE outlet_authorities SET authority_node_id='cloud-local',authority_epoch=1 WHERE outlet_id=:id",
            { id: seedIds.outlet },
          );
        }
      },
    );
    await step(
      "signing out clears the visible workspace and returns to login",
      async () => {
        await page
          .getByRole("button", { name: "Sign out", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Connect to kitchen →", exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole("heading", { name: "Order counter", exact: true })
            .count(),
          0,
        );
      },
    );
    const requested: string[] = [];
    page.on("request", (r) => requested.push(new URL(r.url()).pathname));
    await step(
      "a cook without enrollment sees a useful prompt instead of forbidden endpoint polling",
      async () => {
        await login(page, "cook@kdsfac.test");
        await page
          .getByText(
            "This kitchen account needs an enrolled display credential.",
            { exact: false },
          )
          .waitFor();
        assert.equal(
          await page
            .getByRole("heading", { name: "Order counter", exact: true })
            .count(),
          0,
        );
        assert(!requested.includes("/api/v1/menu/items"));
        assert(!requested.includes("/api/v1/kitchen/tickets"));
        assert(!requested.includes("/api/v1/devices"));
        await page
          .getByRole("button", { name: "Sign out", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Connect to kitchen →", exact: true })
          .waitFor();
        requested.length = 0;
      },
    );
    await step(
      "an enrolled cook sees only kitchen controls and can prepare the assigned ticket",
      async () => {
        await login(page, "cook@kdsfac.test", credential);
        await page
          .getByRole("button", { name: "Start preparing", exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole("heading", { name: "Order counter", exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("heading", { name: "Registered displays", exact: true })
            .count(),
          0,
        );
        await page
          .getByRole("button", { name: "Start preparing", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Preparation started" })
          .waitFor();
        await page
          .getByRole("button", { name: "Bump item", exact: true })
          .click();
        await page.getByText("Done ✓", { exact: true }).waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "Recall item", exact: true })
            .count(),
          0,
        );
        assert(!requested.includes("/api/v1/menu/items"));
        await page.screenshot({
          path: artifactDir + "kitchen.png",
          fullPage: true,
        });
        await page
          .getByRole("button", { name: "Sign out", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Connect to kitchen →", exact: true })
          .waitFor();
        requested.length = 0;
      },
    );
    await step(
      "a cashier loads ordering without kitchen endpoints and fits a mobile viewport",
      async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await login(page, "cashier@kdsfac.test");
        await page
          .getByRole("heading", { name: "Order counter", exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole("heading", { name: "Kitchen board", exact: true })
            .count(),
          0,
        );
        assert(!requested.includes("/api/v1/kitchen/tickets"));
        const fits = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        );
        assert(fits, "Console overflows the mobile viewport");
        await page.screenshot({
          path: artifactDir + "cashier-mobile.png",
          fullPage: true,
        });
      },
    );

    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page
      .getByRole("button", { name: "Connect to kitchen →", exact: true })
      .waitFor();
    await page.setViewportSize({ width: 1440, height: 1100 });
    await login(page, "owner@kdsfac.local");
    let newOutlet = "",
      pairingCode = "";
    await step(
      "a manager creates a fresh outlet and configures two stations and menu routes in the UI",
      async () => {
        await page
          .getByLabel("New outlet name", { exact: true })
          .fill("UI restaurant");
        await page
          .getByRole("button", { name: "Create and open outlet", exact: true })
          .click();
        await page
          .locator(".outlet-context")
          .getByText("UI restaurant", { exact: true })
          .waitFor();
        newOutlet = await page
          .getByLabel("Current outlet", { exact: true })
          .inputValue();
        assert.match(newOutlet, /^[0-9a-f-]{36}$/i);
        for (const name of ["Grill", "Fryer"]) {
          await page.getByLabel("Station name", { exact: true }).fill(name);
          await page
            .getByRole("button", { name: "Save station", exact: true })
            .click();
          await page
            .getByRole("status")
            .filter({ hasText: "Station saved" })
            .waitFor();
        }
        for (const [name, station, price] of [
          ["Burger", "Grill", "5.00"],
          ["Chips", "Fryer", "2.25"],
        ]) {
          await page.getByLabel("Menu item name", { exact: true }).fill(name!);
          await page
            .getByLabel("Preparation station", { exact: true })
            .selectOption({ label: station! });
          await page.getByLabel("Price", { exact: true }).fill(price!);
          await page
            .getByRole("button", { name: "Save menu item", exact: true })
            .click();
          await page
            .getByRole("status")
            .filter({ hasText: "Menu item saved" })
            .waitFor();
        }
      },
    );
    await step(
      "a manager creates staff and approves a station-limited one-time pairing code",
      async () => {
        await page
          .getByLabel("Staff email", { exact: true })
          .fill("ui-cook@kdsfac.test");
        await page
          .getByLabel("Initial staff password", { exact: true })
          .fill(password);
        await page
          .getByRole("button", { name: "Create staff account", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Staff account created" })
          .waitFor();
        await page.screenshot({
          path: artifactDir + "outlet-configuration.png",
          fullPage: true,
        });
        await page
          .getByLabel("Display name", { exact: true })
          .fill("Fryer display");
        await page
          .getByRole("group", { name: "New display stations", exact: true })
          .getByRole("checkbox", { name: "Fryer", exact: true })
          .check();
        await page
          .getByRole("button", { name: "Generate pairing code", exact: true })
          .click();
        await page
          .getByLabel("New display pairing code", { exact: true })
          .waitFor();
        pairingCode = (await page
          .getByLabel("New display pairing code", { exact: true })
          .textContent())!.trim();
        assert(pairingCode.length >= 43);
      },
    );
    const add = async (name: string) => {
      const article = page
        .locator("article")
        .filter({ has: page.getByRole("heading", { name, exact: true }) });
      assert.equal(await article.count(), 1);
      await article
        .getByRole("button", { name: "Add to order", exact: true })
        .click();
    };
    await step(
      "cashier basket quantities notes draft amendment and queued cancellation work together",
      async () => {
        await add("Burger");
        await add("Chips");
        await page.getByLabel("Quantity 1", { exact: true }).fill("2");
        await page.getByLabel("Notes 2", { exact: true }).fill("No salt");
        await page
          .getByRole("button", { name: "Save draft", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Draft saved with current menu prices" })
          .waitFor();
        await page
          .getByLabel("Saved order", { exact: true })
          .locator("option")
          .nth(1)
          .waitFor({ state: "attached" });
        assert.equal(
          await page
            .getByLabel("Saved order", { exact: true })
            .locator("option")
            .count(),
          2,
        );
        await page
          .getByLabel("Saved order", { exact: true })
          .selectOption({ index: 1 });
        await page
          .getByRole("button", { name: "Open draft", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Saved draft loaded" })
          .waitFor();
        await page
          .locator(".basket-line")
          .filter({ has: page.getByText("Chips", { exact: true }) })
          .locator('input[type="number"]')
          .fill("2");
        await page
          .getByRole("button", { name: "Save draft", exact: true })
          .click();
        await page
          .locator(".basket")
          .getByText("$14.50", { exact: false })
          .waitFor();
        await page
          .getByRole("button", { name: "Submit order", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Order submitted to kitchen" })
          .waitFor();
        await page.getByText("2 active items", { exact: true }).waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "Start preparing", exact: true })
            .count(),
          2,
        );
        await page
          .getByLabel("Saved order", { exact: true })
          .locator("option")
          .nth(1)
          .waitFor({ state: "attached" });
        assert.equal(
          await page
            .getByLabel("Saved order", { exact: true })
            .locator("option")
            .count(),
          2,
        );
        await page
          .getByLabel("Saved order", { exact: true })
          .selectOption({ index: 1 });
        await page
          .getByLabel("Cancellation reason", { exact: true })
          .fill("Customer changed plans");
        await page
          .getByRole("button", { name: "Cancel selected order", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Order cancelled" })
          .waitFor();
        await page.getByText("0 active items", { exact: true }).waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "Start preparing", exact: true })
            .count(),
          0,
        );
        await page
          .getByRole("button", { name: "New order", exact: true })
          .click();
        await add("Burger");
        await add("Chips");
        await page
          .getByRole("button", { name: "Save draft", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Submit order", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Order submitted to kitchen" })
          .waitFor();
      },
    );
    await step(
      "a newly created cook pairs through the UI and receives only the approved station",
      async () => {
        const cook = await context.newPage();
        cook.on("pageerror", (error) => pageErrors.push(error.message));
        await cook.goto(webUrl);
        await cook.getByLabel("Outlet ID", { exact: true }).fill(newOutlet);
        await login(cook, "ui-cook@kdsfac.test");
        await cook
          .getByLabel("Pairing code", { exact: true })
          .fill(pairingCode);
        await cook
          .getByRole("button", { name: "Pair this display", exact: true })
          .click();
        await cook
          .getByRole("button", { name: "Start preparing", exact: true })
          .waitFor();
        assert.equal(
          await cook
            .getByRole("heading", { name: "1 × Chips", exact: true })
            .count(),
          1,
        );
        assert.equal(
          await cook
            .getByRole("heading", { name: "1 × Burger", exact: true })
            .count(),
          0,
        );
        await cook
          .getByRole("button", { name: "Start preparing", exact: true })
          .click();
        await cook
          .getByRole("status")
          .filter({ hasText: "Preparation started" })
          .waitFor();
        await cook
          .getByRole("button", { name: "Bump item", exact: true })
          .click();
        await cook.getByText("Done ✓", { exact: true }).waitFor();
        await cook.screenshot({
          path: artifactDir + "paired-kitchen.png",
          fullPage: true,
        });
        await cook.close();
      },
    );
    await step(
      "catalog changes archive new sales without rewriting an existing kitchen snapshot",
      async () => {
        await page
          .getByLabel("Edit menu item", { exact: true })
          .selectOption({ label: "Burger" });
        await page
          .getByLabel("Menu item name", { exact: true })
          .fill("Burger deluxe");
        await page.getByLabel("Price", { exact: true }).fill("9.00");
        await page
          .getByRole("checkbox", {
            name: "Available for new orders",
            exact: true,
          })
          .uncheck();
        await page
          .getByRole("button", { name: "Save menu item", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({ hasText: "Menu item saved" })
          .waitFor();
        assert.equal(
          await page
            .getByRole("heading", { name: "1 × Burger", exact: true })
            .count(),
          1,
        );
        assert.equal(
          await page
            .getByRole("heading", { name: "Burger deluxe", exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page
            .locator(".basket")
            .getByText("Unavailable menu item", { exact: true })
            .count(),
          0,
        );
        await page
          .locator(".workspace")
          .screenshot({ path: artifactDir + "outlet-operations.png" });
      },
    );

    await step(
      "a manager revokes the paired display through the UI",
      async () => {
        await page
          .getByRole("button", { name: "Refresh devices", exact: true })
          .click();
        await page
          .getByLabel("Display", { exact: true })
          .selectOption({ label: "Fryer display" });
        await page
          .getByLabel("Reason for revoking display", { exact: true })
          .fill("Display replaced");
        await page
          .getByRole("button", { name: "Revoke display access", exact: true })
          .click();
        await page
          .getByRole("status")
          .filter({
            hasText: "Display revoked. Its credential no longer grants access.",
          })
          .waitFor();
        await page
          .getByLabel("Display", { exact: true })
          .selectOption({ label: "Fryer display · Revoked" });
        await page
          .getByText(
            "This display is revoked. Enroll a new credential to restore access.",
            { exact: true },
          )
          .waitFor();
      },
    );
  }
  assert.deepEqual(pageErrors, []);
  await browser.close();
  browser = undefined;
  // Give each browser suite an independent API instance and login-rate budget.
  // Both instances run the production authentication limiter unchanged.
  await new Promise<void>((resolve) => api!.close(() => resolve()));
  api = createServer(
    createApp(db, {
      nodeId: "cloud-local",
      role: "cloud",
      origin: "http://localhost",
    }).app,
  );
  await new Promise<void>((resolve) =>
    api!.listen(address.port, "127.0.0.1", resolve),
  );
  await durableChecks({
    webUrl,
    apiUrl,
    db,
    password,
    credential,
    artifactDir,
    step,
  });
  console.log(`${checks} browser checks passed; screenshots: ${artifactDir}`);
} catch (error) {
  if (browser) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        console.error(
          "Browser failure status:",
          await page
            .locator('p[role="status"]')
            .allTextContents()
            .catch(() => ["<unavailable>"]),
        );
        await page
          .screenshot({ path: artifactDir + "failure.png", fullPage: true })
          .catch(() => {});
      }
    }
  }
  throw error;
} finally {
  await browser?.close();
  await vite?.close();
  if (api) await new Promise<void>((resolve) => api!.close(() => resolve()));
  await db.close();
  if (schemaCreated) await admin.exec(`DROP SCHEMA ${schema} CASCADE`);
  await admin.close();
}

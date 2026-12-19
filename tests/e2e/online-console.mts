import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { Database } from "../../packages/database/src/index.js";
import { seed, seedIds } from "../../packages/database/src/seed.js";
import { hashPassword } from "../../packages/database/src/password.js";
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
  password = "browser-phase1a-password";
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
let passwordVisibilityChecked = false;
async function submitLogin(page: Page, email: string) {
  await page.getByLabel("Email", { exact: true }).fill(email);
  const passwordInput = page.getByLabel("Password", { exact: true });
  await passwordInput.fill(password);
  if (!passwordVisibilityChecked) {
    await page.getByRole("button", { name: "Show password" }).click();
    assert.equal(await passwordInput.getAttribute("type"), "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    assert.equal(await passwordInput.getAttribute("type"), "password");
    passwordVisibilityChecked = true;
  }
  await page
    .getByRole("button", { name: "Sign in to manager portal →", exact: true })
    .click();
}
async function login(page: Page, email: string) {
  await submitLogin(page, email);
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
    webRoot = fileURLToPath(new URL("../../apps/manager/", import.meta.url));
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
    .getByRole("button", {
      name: "Sign in to manager portal →",
      exact: true,
    })
    .waitFor();
  await step(
    "public tenant registration creates a pending workspace and blocks owner login",
    async () => {
      const ownerEmail = `registration-${randomUUID()}@kdsfac.test`;
      await page.goto(`${webUrl}/register`);
      await page
        .getByRole("heading", {
          name: "Register your KDSFAC workspace.",
          exact: false,
        })
        .waitFor();
      await page
        .getByLabel("Business / tenant name", { exact: true })
        .fill("Registration test tenant");
      await page
        .getByLabel("First outlet name", { exact: true })
        .fill("Registration test outlet");
      await page.getByLabel("Country", { exact: true }).fill("Zimbabwe");
      await page.getByLabel(/Region \/ state \/ province/).fill("Harare");
      await page.getByLabel(/Business contact phone/).fill("+263771234567");
      await page
        .getByLabel("Owner / manager email", { exact: true })
        .fill(ownerEmail);
      await page.getByLabel("Password", { exact: true }).fill(password);
      const response = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/public/tenant-registrations") &&
          r.status() === 201,
      );
      await page.getByRole("button", { name: "Register tenant" }).click();
      const registration = await (await response).json();
      assert.equal(registration.status, "pending_payment");
      assert.match(registration.tenant.id, /^[0-9a-f-]{36}$/i);
      assert.match(registration.outlet.id, /^[0-9a-f-]{36}$/i);
      await page.getByText(registration.tenant.id, { exact: true }).waitFor();
      const [tenant] = await db.rows(
        "SELECT status,country,region,phone FROM tenants WHERE id=:id",
        { id: registration.tenant.id },
      );
      assert.equal(tenant?.status, "pending_payment");
      assert.equal(tenant?.country, "Zimbabwe");
      assert.equal(tenant?.region, "Harare");
      assert.equal(tenant?.phone, "+263771234567");
      const loginResponse = await page.request.post(
        `${apiUrl}/api/v1/manager/auth/login`,
        {
          data: {
            email: ownerEmail,
            password,
          },
        },
      );
      assert.equal(loginResponse.status(), 401);
      assert.equal(
        (
          await db.rows(
            "SELECT country,region,phone FROM tenants WHERE id=:id",
            {
              id: registration.tenant.id,
            },
          )
        )[0]?.country,
        "Zimbabwe",
      );
      await db.exec("UPDATE tenants SET status='active' WHERE id=:id", {
        id: registration.tenant.id,
      });
      const activatedLogin = await page.request.post(
        `${apiUrl}/api/v1/manager/auth/login`,
        {
          data: {
            email: ownerEmail,
            password,
          },
        },
      );
      assert.equal(activatedLogin.status(), 200);
      await page.goto(webUrl);
    },
  );
  await step(
    "manager signs in to the tenant backoffice and manages orders",
    async () => {
      await login(page, "owner@kdsfac.local");
      await page
        .getByRole("heading", { name: "Order management", exact: true })
        .waitFor();
      await page
        .getByRole("heading", { name: "Registered KDS devices", exact: true })
        .waitFor();
      assert.equal(
        await page
          .getByRole("heading", { name: "Kitchen board", exact: true })
          .count(),
        0,
      );
      assert.equal(
        await page
          .getByRole("button", { name: "Start preparing", exact: true })
          .count(),
        0,
      );
      await page
        .getByRole("button", { name: "Add to order", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Save draft", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Submit order", exact: true })
        .click();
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
          .getByText("Read-only · this server is not the assigned authority", {
            exact: true,
          })
          .waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "Add to order", exact: true })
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
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page
        .getByRole("button", {
          name: "Sign in to manager portal →",
          exact: true,
        })
        .waitFor();
      assert.equal(
        await page
          .getByRole("heading", { name: "Order management", exact: true })
          .count(),
        0,
      );
    },
  );
  const requested: string[] = [];
  page.on("request", (r) => requested.push(new URL(r.url()).pathname));
  await step(
    "cooks are denied while cashiers receive only their permitted backoffice access",
    async () => {
      await submitLogin(page, "cook@kdsfac.test");
      await page
        .getByText("This account does not have Manager portal access.", {
          exact: false,
        })
        .waitFor();
      assert.equal(
        await page
          .getByRole("heading", { name: "Order management", exact: true })
          .count(),
        0,
      );
      assert(!requested.includes("/api/v1/menu/items"));
      assert(!requested.includes("/api/v1/kitchen/tickets"));
      assert(!requested.includes("/api/v1/devices"));
      requested.length = 0;
      await submitLogin(page, "cashier@kdsfac.test");
      await page
        .getByRole("heading", { name: "Order management", exact: true })
        .waitFor();
      assert(requested.includes("/api/v1/menu/items"));
      assert(!requested.includes("/api/v1/kitchen/tickets"));
      assert(!requested.includes("/api/v1/devices"));
      assert.equal(
        await page
          .getByRole("heading", { name: "Registered KDS devices", exact: true })
          .count(),
        0,
      );
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
    },
  );

  await page.setViewportSize({ width: 1440, height: 1100 });
  await login(page, "owner@kdsfac.local");
  let newOutlet = "";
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
    "a manager creates staff and issues mobile pairing and desktop activation credentials",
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
        .getByRole("group", { name: "Mobile display stations", exact: true })
        .getByRole("checkbox", { name: "Fryer", exact: true })
        .check();
      await page
        .getByRole("button", { name: "Generate pairing code", exact: true })
        .click();
      await page
        .getByLabel("New display pairing code", { exact: true })
        .waitFor();
      const pairingCode = (await page
        .getByLabel("New display pairing code", { exact: true })
        .textContent())!.trim();
      assert(pairingCode.length >= 43);
      const desktopStations = page.getByRole("group", {
        name: "Desktop stations",
        exact: true,
      });
      await desktopStations.getByRole("checkbox", { name: "Grill" }).check();
      await page
        .getByRole("button", { name: "Generate activation key", exact: true })
        .click();
      await page
        .getByLabel("New desktop activation key", { exact: true })
        .waitFor();
      assert(
        (await page
          .getByLabel("New desktop activation key", { exact: true })
          .textContent())!.trim().length >= 43,
      );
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
  assert.deepEqual(pageErrors, []);
  await browser.close();
  browser = undefined;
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

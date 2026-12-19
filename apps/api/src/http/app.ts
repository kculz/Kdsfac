import { randomUUID } from "node:crypto";
import express, {
  type Express,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { z, ZodError } from "zod";
import type { Database } from "@kdsfac/database";
import { DomainError } from "@kdsfac/domain";
import {
  loginSchema,
  managerLoginSchema,
  managerSelectWorkspaceSchema,
  syncPushSchema,
  createStationSchema,
  updateStationSchema,
  createMenuItemSchema,
  updateMenuItemSchema,
  createStaffSchema,
  updateStaffSchema,
  createInventoryItemSchema,
  updateInventoryItemSchema,
  adjustInventoryStockSchema,
  planTierSchema,
  billingCycleSchema,
  platformPricingSchema,
  tenantPlanInputSchema,
  createPairingSchema,
  claimPairingSchema,
  createDeviceActivationSchema,
  deviceActivationKeySchema,
  amendOrderSchema,
  cancelOrderSchema,
  createOutletSchema,
  updateOutletSchema,
  createOrderSchema,
  versionSchema,
  enrollSchema,
  kitchenActionSchema,
  deviceAssignmentsSchema,
  revokeDeviceSchema,
  configureStationPrinterSchema,
  completePrintJobSchema,
  uuid,
} from "@kdsfac/contracts";
import { log } from "@kdsfac/observability";
import { permit, type Principal } from "../modules/identity/index.js";
import { SynchronizationProtocol } from "../bootstrap/synchronization.js";
import { services } from "../bootstrap/services.js";
import type { CommandContext } from "../modules/synchronization/index.js";
import { PlatformAdminIdentityService } from "../modules/platform-admin/identity.js";
import {
  EmailService,
  type EmailSender,
  type SmtpConfig,
} from "../modules/notifications/email.js";
export function createApp(
  db: Database,
  config: {
    nodeId: string;
    role: "edge" | "cloud";
    origin: string | string[];
    platformMfaKey?: string;
    smtp?: SmtpConfig;
    emailService?: EmailSender;
    environment?: "development" | "test" | "production";
  },
): {
  app: Express;
  identity: ReturnType<typeof services>["identity"];
  emailService: EmailSender;
} {
  const app = express(),
    s = services(db, config.nodeId, config.role),
    environment = config.environment ?? "development",
    emailService =
      config.emailService ??
      new EmailService(
        config.smtp ?? { port: 587, secure: false },
        environment,
      ),
    platformIdentity = new PlatformAdminIdentityService(
      db,
      config.platformMfaKey,
      config.nodeId,
      config.role,
      emailService,
      environment,
    );
  app.disable("x-powered-by");
  app.use(
    helmet(),
    cors({ origin: config.origin }),
    express.json({ limit: "128kb" }),
  );
  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader("X-Request-Id", res.locals.requestId);
    const started = Date.now();
    res.once("finish", () =>
      log("info", "HTTP request", {
        requestId: res.locals.requestId,
        method: _req.method,
        path: _req.path,
        status: res.statusCode,
        durationMs: Date.now() - started,
      }),
    );
    next();
  });
  app.get("/health/live", (_req, res) => res.json({ status: "ok" }));
  app.get("/health/ready", async (_req, res) => {
    try {
      await db.assertMigrationsCurrent();
      res.json({ status: "ready", role: config.role, nodeId: config.nodeId });
    } catch {
      res.status(503).json({ status: "not_ready" });
    }
  });
  const router = express.Router();
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use("/api/v1", router);
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (_req, res) =>
        res.status(429).json({
          error: {
            code: "RATE_LIMITED",
            message: "Retry later",
            requestId: res.locals.requestId,
          },
        }),
    }),
  );
  router.post(
    "/auth/login",
    rateLimit({ windowMs: 60000, limit: 10, legacyHeaders: false }),
    async (req, res) =>
      res.json(await s.identity.login(loginSchema.parse(req.body))),
  );
  router.post(
    "/manager/auth/login",
    rateLimit({ windowMs: 60000, limit: 10, legacyHeaders: false }),
    async (req, res) =>
      res.json(
        await s.identity.loginByEmail(managerLoginSchema.parse(req.body)),
      ),
  );
  router.post(
    "/manager/auth/select-workspace",
    rateLimit({ windowMs: 60000, limit: 10, legacyHeaders: false }),
    async (req, res) =>
      res.json(
        await s.identity.selectWorkspace(
          managerSelectWorkspaceSchema.parse(req.body),
        ),
      ),
  );
  router.post(
    "/devices/activate",
    rateLimit({ windowMs: 60000, limit: 10, legacyHeaders: false }),
    async (req, res) => {
      const { key } = deviceActivationKeySchema.parse(req.body);
      res.json(await s.devices.activate(key, res.locals.requestId));
    },
  );
  router.post("/auth/refresh", async (req, res) =>
    res.json(
      await s.identity.refresh(
        z
          .object({ refreshToken: z.string().min(32).max(128) })
          .strict()
          .parse(req.body).refreshToken,
      ),
    ),
  );
  router.get("/public/pricing", async (_req, res) =>
    res.json(await platformIdentity.getPricing()),
  );
  router.post(
    "/public/tenant-registrations",
    rateLimit({ windowMs: 60000, limit: 5, legacyHeaders: false }),
    async (req, res) => {
      const input = z
        .object({
          tenantName: z.string().trim().min(1).max(100),
          outletName: z
            .string()
            .trim()
            .max(100)
            .optional()
            .transform((v) => (v && v.length > 0 ? v : "Main Outlet")),
          ownerEmail: z.email().max(254),
          ownerPassword: z.string().min(12).max(256),
          country: z.string().trim().min(2).max(100),
          region: z.string().trim().max(100).optional(),
          phone: z
            .string()
            .trim()
            .regex(/^\+[1-9]\d{7,14}$/, "Use an international phone number")
            .optional(),
          planTier: planTierSchema.optional(),
          billingCycle: billingCycleSchema.optional(),
          extraUsers: z.number().int().min(0).max(500).optional(),
          extraScreens: z.number().int().min(0).max(500).optional(),
          extraOutlets: z.number().int().min(0).max(200).optional(),
        })
        .strict()
        .parse(req.body);
      res
        .status(201)
        .json(
          await platformIdentity.registerTenant(res.locals.requestId, input),
        );
    },
  );
  const platformRouter = express.Router();
  platformRouter.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  platformRouter.post(
    "/auth/login",
    rateLimit({ windowMs: 60000, limit: 5, legacyHeaders: false }),
    async (req, res) => {
      const input = z
        .object({
          email: z.email().max(254),
          password: z.string().min(1).max(256),
        })
        .strict()
        .parse(req.body);
      res.json(await platformIdentity.beginLogin(input, res.locals.requestId));
    },
  );
  platformRouter.post(
    "/auth/email-otp",
    rateLimit({ windowMs: 60000, limit: 3, legacyHeaders: false }),
    async (req, res) => {
      const { challengeToken } = z
        .object({ challengeToken: z.string().min(32).max(128) })
        .strict()
        .parse(req.body);
      res.json(
        await platformIdentity.sendEmailOtp(
          challengeToken,
          res.locals.requestId,
        ),
      );
    },
  );
  platformRouter.post(
    "/auth/verify",
    rateLimit({ windowMs: 60000, limit: 5, legacyHeaders: false }),
    async (req, res) => {
      const input = z
        .object({
          challengeToken: z.string().min(32).max(128),
          method: z.enum(["authenticator", "email"]),
          code: z.string().regex(/^\d{6}$/),
        })
        .strict()
        .parse(req.body);
      res.json(await platformIdentity.verifyLogin(input, res.locals.requestId));
    },
  );
  platformRouter.post("/auth/refresh", async (req, res) =>
    res.json(
      await platformIdentity.refresh(
        z
          .object({ refreshToken: z.string().min(32).max(128) })
          .strict()
          .parse(req.body).refreshToken,
        res.locals.requestId,
      ),
    ),
  );
  platformRouter.use(async (req, res, next) => {
    try {
      const value = req.get("Authorization");
      if (!value?.startsWith("Bearer "))
        throw new DomainError("NOT_AUTHORIZED", "Bearer token required", 401);
      res.locals.platformAdmin = await platformIdentity.authenticate(
        value.slice(7),
      );
      next();
    } catch (error) {
      next(error);
    }
  });
  platformRouter.post("/auth/logout", async (req, res) => {
    const value = req.get("Authorization")!;
    await platformIdentity.logout(value.slice(7), res.locals.requestId);
    res.status(204).end();
  });
  platformRouter.get("/auth/me", (_req, res) =>
    res.json(res.locals.platformAdmin),
  );
  platformRouter.get("/pricing", async (_req, res) =>
    res.json(await platformIdentity.getPricing()),
  );
  platformRouter.put("/pricing", async (req, res) => {
    const input = platformPricingSchema.parse(req.body);
    const admin = res.locals.platformAdmin as { id: string };
    res.json(
      await platformIdentity.updatePricing(
        admin.id,
        res.locals.requestId,
        input,
      ),
    );
  });
  platformRouter.get("/tenants", async (_req, res) =>
    res.json(await platformIdentity.tenants()),
  );
  platformRouter.post("/tenants/:tenantId/activate", async (req, res) => {
    const tenantId = uuid.parse(req.params.tenantId);
    const admin = res.locals.platformAdmin as { id: string };
    res.json(
      await platformIdentity.activateTenant(
        admin.id,
        res.locals.requestId,
        tenantId,
      ),
    );
  });
  platformRouter.patch("/tenants/:tenantId/plan", async (req, res) => {
    const tenantId = uuid.parse(req.params.tenantId);
    const input = tenantPlanInputSchema.parse(req.body);
    const admin = res.locals.platformAdmin as { id: string };
    res.json(
      await platformIdentity.updateTenantPlan(
        admin.id,
        res.locals.requestId,
        tenantId,
        input,
      ),
    );
  });
  platformRouter.post("/tenants", async (req, res) => {
    const input = z
      .object({
        tenantName: z.string().trim().min(1).max(100),
        outletName: z
          .string()
          .trim()
          .max(100)
          .optional()
          .transform((v) => (v && v.length > 0 ? v : "Main Outlet")),
        ownerEmail: z.email().max(254),
        ownerPassword: z.string().min(12).max(256),
        planTier: planTierSchema.optional(),
        billingCycle: billingCycleSchema.optional(),
        extraUsers: z.number().int().min(0).max(500).optional(),
        extraScreens: z.number().int().min(0).max(500).optional(),
        extraOutlets: z.number().int().min(0).max(200).optional(),
      })
      .strict()
      .parse(req.body);
    const admin = res.locals.platformAdmin as { id: string };
    res
      .status(201)
      .json(
        await platformIdentity.createTenant(
          admin.id,
          res.locals.requestId,
          input,
        ),
      );
  });
  router.use("/platform", platformRouter);
  router.use(async (req, res, next) => {
    res.locals.principal = await s.identity.authenticate(
      bearer(req),
      req.get("X-Device-Token"),
    );
    next();
  });
  router.post("/auth/logout", async (req, res) => {
    await s.identity.logout(bearer(req));
    res.status(204).end();
  });
  router.post("/auth/switch-outlet", async (req, res) => {
    const input = z.object({ outletId: uuid }).strict().parse(req.body);
    res.json(
      await s.identity.switchOutlet(
        res.locals.principal,
        input.outletId,
        bearer(req),
      ),
    );
  });
  router.get("/outlets", async (_req, res) =>
    res.json(await s.tenancy.list(res.locals.principal)),
  );
  router.get("/me", (_req, res) => res.json(res.locals.principal));
  router.get("/context", async (_req, res) =>
    res.json(await s.tenancy.context(res.locals.principal)),
  );
  const principal = (res: Response, permission: string): Principal => {
    const p = res.locals.principal as Principal;
    permit(p, permission);
    return p;
  };
  const command = async (
    req: Request,
    res: Response,
    p: Principal,
    name: string,
    payload: unknown,
    work: (ctx: CommandContext) => Promise<unknown>,
  ) => {
    const key = uuid.parse(req.get("Idempotency-Key"));
    const epoch = z.coerce
      .number()
      .int()
      .positive()
      .parse(req.get("X-Authority-Epoch"));
    return s.commands.run(
      p,
      key,
      epoch,
      name,
      payload,
      res.locals.requestId,
      work,
    );
  };
  router.post("/outlets", async (req, res) => {
    const p = principal(res, "outlets.create"),
      input = createOutletSchema.parse(req.body);
    await s.tenancy.assertCapacity(p.tenantId, "outlets");
    res
      .status(201)
      .json(
        await command(req, res, p, "outlet.create", input, (ctx) =>
          s.tenancy.create(ctx, input),
        ),
      );
  });
  router.patch("/outlets/:id", async (req, res) => {
    const p = principal(res, "outlets.create"),
      id = uuid.parse(req.params.id),
      input = updateOutletSchema.parse(req.body);
    res.json(
      await command(req, res, p, "outlet.update", { id, ...input }, (ctx) =>
        s.tenancy.update(ctx, id, input),
      ),
    );
  });
  router.get("/menu/items", async (_req, res) =>
    res.json(await s.catalog.menu(principal(res, "orders.read"))),
  );
  router.get("/devices", async (_req, res) =>
    res.json(await s.devices.list(principal(res, "devices.manage"))),
  );
  router.post("/devices/enroll", async (req, res) => {
    const p = principal(res, "devices.manage"),
      input = enrollSchema.parse(req.body);
    res
      .status(201)
      .json(
        await command(req, res, p, "device.enroll", input, (ctx) =>
          s.devices.enroll(ctx, input),
        ),
      );
  });
  router.post("/devices/activation-keys", async (req, res) => {
    const p = principal(res, "devices.manage"),
      input = createDeviceActivationSchema.parse(req.body);
    if (!input.deviceId) {
      await s.tenancy.assertCapacity(p.tenantId, "screens");
    }
    res
      .status(201)
      .json(
        await command(req, res, p, "device.activation.create", input, (ctx) =>
          s.devices.createActivation(ctx, input),
        ),
      );
  });
  router.get("/stations", async (_req, res) => {
    const p = res.locals.principal as Principal;
    if (
      ![
        "devices.manage",
        "routing.manage",
        "catalog.manage",
        "printing.manage",
      ].some((permission) => p.permissions.includes(permission))
    )
      throw new DomainError(
        "NOT_AUTHORIZED",
        "Station configuration permission required",
        403,
      );
    res.json(await s.stations.list(p));
  });
  router.post("/stations", async (req, res) => {
    const p = principal(res, "routing.manage"),
      input = createStationSchema.parse(req.body);
    await s.tenancy.assertFeature(
      p.tenantId,
      "stations",
      "Kitchen stations setup",
    );
    res
      .status(201)
      .json(
        await command(req, res, p, "station.create", input, (ctx) =>
          s.stations.create(ctx, input),
        ),
      );
  });
  router.patch("/stations/:id", async (req, res) => {
    const p = principal(res, "routing.manage"),
      id = uuid.parse(req.params.id),
      input = updateStationSchema.parse(req.body);
    await s.tenancy.assertFeature(
      p.tenantId,
      "stations",
      "Kitchen stations setup",
    );
    res.json(
      await command(req, res, p, "station.update", { id, ...input }, (ctx) =>
        s.stations.update(ctx, id, input),
      ),
    );
  });
  router.get("/catalog/items", async (_req, res) =>
    res.json(await s.catalog.menu(principal(res, "catalog.manage"), true)),
  );
  router.post("/menu/items", async (req, res) => {
    const p = principal(res, "catalog.manage"),
      input = createMenuItemSchema.parse(req.body);
    res
      .status(201)
      .json(
        await command(req, res, p, "menu.create", input, (ctx) =>
          s.catalog.create(ctx, input),
        ),
      );
  });
  router.patch("/menu/items/:id", async (req, res) => {
    const p = principal(res, "catalog.manage"),
      id = uuid.parse(req.params.id),
      input = updateMenuItemSchema.parse(req.body);
    res.json(
      await command(req, res, p, "menu.update", { id, ...input }, (ctx) =>
        s.catalog.update(ctx, id, input),
      ),
    );
  });
  router.get("/staff", async (_req, res) =>
    res.json(await s.staff.list(principal(res, "staff.manage"))),
  );
  router.post("/staff", async (req, res) => {
    const p = principal(res, "staff.manage"),
      input = createStaffSchema.parse(req.body);
    await s.tenancy.assertFeature(p.tenantId, "staff", "Staff management");
    await s.tenancy.assertCapacity(p.tenantId, "users");
    res
      .status(201)
      .json(
        await command(req, res, p, "staff.create", input, (ctx) =>
          s.staff.create(ctx, input),
        ),
      );
  });
  router.patch("/staff/:id", async (req, res) => {
    const p = principal(res, "staff.manage"),
      id = uuid.parse(req.params.id),
      input = updateStaffSchema.parse(req.body);
    await s.tenancy.assertFeature(p.tenantId, "staff", "Staff management");
    res.json(
      await command(req, res, p, "staff.update", { id, ...input }, (ctx) =>
        s.staff.update(ctx, id, input),
      ),
    );
  });
  router.get("/inventory", async (_req, res) => {
    const p = principal(res, "catalog.manage");
    await s.tenancy.assertFeature(
      p.tenantId,
      "inventory",
      "Inventory & recipe management",
    );
    res.json(await s.inventory.list(p));
  });
  router.post("/inventory", async (req, res) => {
    const p = principal(res, "catalog.manage"),
      input = createInventoryItemSchema.parse(req.body);
    await s.tenancy.assertFeature(
      p.tenantId,
      "inventory",
      "Inventory & recipe management",
    );
    res.status(201).json(await s.inventory.create(p, input));
  });
  router.patch("/inventory/:id", async (req, res) => {
    const p = principal(res, "catalog.manage"),
      id = uuid.parse(req.params.id),
      input = updateInventoryItemSchema.parse(req.body);
    await s.tenancy.assertFeature(
      p.tenantId,
      "inventory",
      "Inventory & recipe management",
    );
    res.json(await s.inventory.update(p, id, input));
  });
  router.post("/inventory/:id/adjust", async (req, res) => {
    const p = principal(res, "catalog.manage"),
      id = uuid.parse(req.params.id),
      input = adjustInventoryStockSchema.parse(req.body);
    await s.tenancy.assertFeature(
      p.tenantId,
      "inventory",
      "Inventory & recipe management",
    );
    res.json(await s.inventory.adjustStock(p, id, input.delta));
  });
  router.get("/reports/profit-summary", async (req, res) => {
    const p = principal(res, "orders.read");
    await s.tenancy.assertFeature(
      p.tenantId,
      "profit",
      "Profit & sales analytics",
    );
    const period = z
      .enum(["today", "week", "month", "all"])
      .default("month")
      .parse(req.query.period);
    res.json(await s.reports.profitSummary(p, period));
  });
  router.post("/devices/pairing-codes", async (req, res) => {
    const p = principal(res, "devices.manage"),
      input = createPairingSchema.parse(req.body);
    await s.tenancy.assertCapacity(p.tenantId, "screens");
    res
      .status(201)
      .json(
        await command(req, res, p, "device.pairing.create", input, (ctx) =>
          s.devices.pairing(ctx, input),
        ),
      );
  });
  router.post(
    "/devices/pair",
    rateLimit({ windowMs: 60000, limit: 10, legacyHeaders: false }),
    async (req, res) => {
      const p = res.locals.principal as Principal,
        input = claimPairingSchema.parse(req.body);
      res
        .status(201)
        .json(
          await command(req, res, p, "device.pair", input, (ctx) =>
            s.devices.claim(ctx, input),
          ),
        );
    },
  );
  router.patch("/devices/:id/assignments", async (req, res) => {
    const p = principal(res, "devices.manage"),
      id = uuid.parse(req.params.id),
      input = deviceAssignmentsSchema.parse(req.body);
    res.json(
      await command(
        req,
        res,
        p,
        "device.assignments.update",
        { id, ...input },
        (ctx) => s.devices.assign(ctx, id, input),
      ),
    );
  });
  router.post("/devices/:id/revoke", async (req, res) => {
    const p = principal(res, "devices.manage"),
      id = uuid.parse(req.params.id),
      input = revokeDeviceSchema.parse(req.body);
    res.json(
      await command(req, res, p, "device.revoke", { id, ...input }, (ctx) =>
        s.devices.revoke(ctx, id, input),
      ),
    );
  });
  router.get("/orders", async (_req, res) =>
    res.json(await s.ordering.list(principal(res, "orders.read"))),
  );
  router.get("/orders/:id", async (req, res) =>
    res.json(
      await s.ordering.get(
        principal(res, "orders.read"),
        uuid.parse(req.params.id),
      ),
    ),
  );
  router.post("/orders", async (req, res) => {
    const p = principal(res, "orders.write"),
      input = createOrderSchema.parse(req.body);
    res
      .status(201)
      .json(
        await command(req, res, p, "order.create", input, (ctx) =>
          s.ordering.create(ctx, input),
        ),
      );
  });
  router.post("/orders/:id/submit", async (req, res) => {
    const p = principal(res, "orders.write"),
      id = uuid.parse(req.params.id),
      input = versionSchema.parse(req.body);
    res.json(
      await command(req, res, p, "order.submit", { id, ...input }, (ctx) =>
        s.ordering.submit(ctx, id, input.expectedVersion),
      ),
    );
  });
  router.post("/orders/:id/amend", async (req, res) => {
    const p = principal(res, "orders.amend"),
      id = uuid.parse(req.params.id),
      input = amendOrderSchema.parse(req.body);
    res.json(
      await command(req, res, p, "order.amend", { id, ...input }, (ctx) =>
        s.ordering.amend(ctx, id, input),
      ),
    );
  });
  router.post("/orders/:id/cancel", async (req, res) => {
    const p = principal(res, "orders.cancel"),
      id = uuid.parse(req.params.id),
      input = cancelOrderSchema.parse(req.body);
    res.json(
      await command(req, res, p, "order.cancel", { id, ...input }, (ctx) =>
        s.ordering.cancel(ctx, id, input),
      ),
    );
  });
  router.get("/kitchen/tickets", async (_req, res) =>
    res.json(await s.kitchen.tickets(principal(res, "kitchen.read"))),
  );
  router.post("/kitchen/items/:id/:action", async (req, res) => {
    const action = kitchenActionSchema.parse(req.params.action),
      p = principal(res, `kitchen.${action}`),
      id = uuid.parse(req.params.id),
      input = versionSchema.parse(req.body);
    res.json(
      await command(req, res, p, `kitchen.${action}`, { id, ...input }, (ctx) =>
        s.ordering.kitchenAction(ctx, id, input.expectedVersion, action),
      ),
    );
  });
  router.get("/station-printers", async (_req, res) => {
    const p = principal(res, "printing.manage");
    await s.tenancy.assertFeature(p.tenantId, "printing", "Station printing");
    res.json(await s.printing.list(p));
  });
  router.put("/stations/:id/printer", async (req, res) => {
    const p = principal(res, "printing.manage"),
      id = uuid.parse(req.params.id),
      input = configureStationPrinterSchema.parse(req.body);
    await s.tenancy.assertFeature(p.tenantId, "printing", "Station printing");
    res.json(
      await command(
        req,
        res,
        p,
        "printer.station.configure",
        { stationId: id, ...input },
        (ctx) => s.printing.configure(ctx, id, input),
      ),
    );
  });
  router.post("/kitchen/tickets/:id/reprint", async (req, res) => {
    const p = principal(res, "printing.manage"),
      id = uuid.parse(req.params.id),
      input = z.object({}).strict().default({}).parse(req.body);
    res
      .status(202)
      .json(
        await command(
          req,
          res,
          p,
          "printer.ticket.reprint",
          { id, ...input },
          (ctx) => s.printing.reprint(ctx, id),
        ),
      );
  });
  router.post("/printer/agent/register", async (req, res) => {
    const p = res.locals.principal as Principal,
      input = z.object({}).strict().default({}).parse(req.body);
    res.json(
      await command(req, res, p, "printer.agent.register", input, (ctx) =>
        s.devices.registerPrintAgent(ctx),
      ),
    );
  });
  router.get("/printer/jobs", async (_req, res) =>
    res.json(await s.printing.claim(res.locals.principal as Principal)),
  );
  router.post("/printer/jobs/:id/complete", async (req, res) =>
    res.json(
      await s.printing.complete(
        res.locals.principal as Principal,
        uuid.parse(req.params.id),
        completePrintJobSchema.parse(req.body),
        res.locals.requestId,
      ),
    ),
  );
  const synchronization = new SynchronizationProtocol(s);
  router.post("/sync/push", async (req, res) => {
    const input = syncPushSchema.parse(req.body);
    res.json(
      await synchronization.push(
        res.locals.principal,
        input.operation,
        res.locals.requestId,
      ),
    );
  });
  router.get("/sync/snapshot", async (_req, res) => {
    res.json(await synchronization.snapshot(res.locals.principal));
  });
  router.get("/sync/pull", async (req, res) => {
    const p = principal(res, "orders.read");
    const query = z
      .object({
        cursor: z.string().max(20).default("0"),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(req.query);
    res.json(await s.commands.pull(p, query.cursor, query.limit));
  });
  app.use((_req, res) =>
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "Route unavailable",
        requestId: res.locals.requestId,
      },
    }),
  );
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const requestId = res.locals.requestId ?? randomUUID();
    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request",
          details: err.issues.map((i) => ({
            path: i.path,
            message: i.message,
          })),
          requestId,
        },
      });
      return;
    }
    if (err instanceof DomainError) {
      res.status(err.status).json({
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          requestId,
        },
      });
      return;
    }
    const dbError = err as { name?: string; status?: number };
    if (dbError.name === "SequelizeUniqueConstraintError") {
      res.status(409).json({
        error: {
          code: "ENTITY_EXISTS",
          message: "Identifier already exists",
          requestId,
        },
      });
      return;
    }
    if (dbError.status === 400 || dbError.status === 413) {
      res.status(dbError.status).json({
        error: {
          code: "INVALID_BODY",
          message: "Invalid JSON or body too large",
          requestId,
        },
      });
      return;
    }
    log("error", "Request failed", {
      requestId,
      error: err instanceof Error ? err.message : "Unknown error",
    });
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Request failed", requestId },
    });
  });
  return { app, identity: s.identity, emailService };
}
function bearer(req: Request) {
  const value = req.get("Authorization");
  if (!value?.startsWith("Bearer "))
    throw new DomainError("NOT_AUTHORIZED", "Bearer token required", 401);
  return value.slice(7);
}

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
  syncPushSchema,
  createStationSchema,
  updateStationSchema,
  createMenuItemSchema,
  updateMenuItemSchema,
  createStaffSchema,
  createPairingSchema,
  claimPairingSchema,
  amendOrderSchema,
  cancelOrderSchema,
  createOutletSchema,
  createOrderSchema,
  versionSchema,
  enrollSchema,
  kitchenActionSchema,
  deviceAssignmentsSchema,
  revokeDeviceSchema,
  uuid,
} from "@kdsfac/contracts";
import { log } from "@kdsfac/observability";
import { permit, type Principal } from "../modules/identity/index.js";
import { SynchronizationProtocol } from "../bootstrap/synchronization.js";
import { services } from "../bootstrap/services.js";
import type { CommandContext } from "../modules/synchronization/index.js";
export function createApp(
  db: Database,
  config: { nodeId: string; role: "edge" | "cloud"; origin: string },
): { app: Express; identity: ReturnType<typeof services>["identity"] } {
  const app = express(),
    s = services(db, config.nodeId, config.role);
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
    res
      .status(201)
      .json(
        await command(req, res, p, "outlet.create", input, (ctx) =>
          s.tenancy.create(ctx, input.name),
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
  router.get("/stations", async (_req, res) => {
    const p = res.locals.principal as Principal;
    if (
      !["devices.manage", "routing.manage", "catalog.manage"].some(
        (permission) => p.permissions.includes(permission),
      )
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
    res
      .status(201)
      .json(
        await command(req, res, p, "staff.create", input, (ctx) =>
          s.staff.create(ctx, input),
        ),
      );
  });
  router.post("/devices/pairing-codes", async (req, res) => {
    const p = principal(res, "devices.manage"),
      input = createPairingSchema.parse(req.body);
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
  return { app, identity: s.identity };
}
function bearer(req: Request) {
  const value = req.get("Authorization");
  if (!value?.startsWith("Bearer "))
    throw new DomainError("NOT_AUTHORIZED", "Bearer token required", 401);
  return value.slice(7);
}

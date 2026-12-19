import { z } from "zod";
export const uuid = z.uuid();
export const moneySchema = z
  .object({
    amountMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .strict();
export const orderStatusSchema = z.enum([
  "draft",
  "submitted",
  "preparing",
  "ready",
  "completed",
  "cancelled",
]);
export const kitchenStatusSchema = z.enum([
  "queued",
  "preparing",
  "bumped",
  "recalled",
]);
export const loginSchema = z
  .object({
    tenantId: uuid,
    outletId: uuid,
    email: z.email(),
    password: z.string().min(1).max(256),
  })
  .strict();
export const managerLoginSchema = z
  .object({
    email: z.email().trim().toLowerCase().max(254),
    password: z.string().min(1).max(256),
  })
  .strict();
export const managerSelectWorkspaceSchema = z
  .object({
    challengeToken: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    tenantId: uuid,
    outletId: uuid,
  })
  .strict();
export const createOutletSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    address: z.string().trim().max(250).optional(),
    contactPhone: z.string().trim().max(40).optional(),
    contactEmail: z.string().trim().max(254).optional(),
    contactPerson: z.string().trim().max(120).optional(),
  })
  .strict();
export const updateOutletSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    address: z.string().trim().max(250).optional(),
    contactPhone: z.string().trim().max(40).optional(),
    contactEmail: z.string().trim().max(254).optional(),
    contactPerson: z.string().trim().max(120).optional(),
  })
  .strict();
export const outletSummarySchema = z.object({
  id: uuid,
  name: z.string(),
  address: z.string().default(""),
  contactPhone: z.string().default(""),
  contactEmail: z.string().default(""),
  contactPerson: z.string().default(""),
  staffCount: z.number().int().nonnegative().default(0),
  deviceCount: z.number().int().nonnegative().default(0),
  menuCount: z.number().int().nonnegative().default(0),
  inventoryCount: z.number().int().nonnegative().default(0),
});
export type OutletSummary = z.infer<typeof outletSummarySchema>;
export const enrollSchema = z
  .object({
    name: z.string().min(1).max(100),
    credential: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    stationIds: z.array(uuid).min(1).max(20),
  })
  .strict();
export const createOrderSchema = z
  .object({
    id: uuid,
    type: z.enum(["dine_in", "takeaway", "delivery"]),
    paymentPolicy: z.enum(["pay_at_counter", "pay_later"]),
    items: z
      .array(
        z
          .object({
            id: uuid,
            menuItemId: uuid,
            quantity: z.number().int().min(1).max(100),
            notes: z.string().max(500).default(""),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .refine(
    (v) => new Set(v.items.map((i) => i.id)).size === v.items.length,
    "Duplicate order line IDs",
  );
export const versionSchema = z
  .object({ expectedVersion: z.number().int().positive() })
  .strict();
export const kitchenActionSchema = z.enum(["start", "bump", "recall"]);
export type KitchenAction = z.infer<typeof kitchenActionSchema>;
export const deviceAssignmentsSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    stationIds: z.array(uuid).min(1).max(20),
  })
  .strict()
  .refine(
    (v) => new Set(v.stationIds).size === v.stationIds.length,
    "Duplicate station assignments",
  );
export const revokeDeviceSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export const eventSchema = z.object({
  eventId: uuid,
  schemaVersion: z.literal(1),
  type: z.string(),
  tenantId: uuid,
  outletId: uuid,
  aggregateType: z.string(),
  aggregateId: uuid,
  aggregateVersion: z.number().int().positive(),
  occurredAt: z.iso.datetime(),
  correlationId: uuid,
  payload: z.record(z.string(), z.unknown()),
});
export const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: uuid,
    details: z.unknown().optional(),
  }),
});
export type CreateOrder = z.infer<typeof createOrderSchema>;
export type DomainEvent = z.infer<typeof eventSchema>;
export interface PendingOperation {
  operationId: string;
  deviceId: string;
  outletId: string;
  authorityEpoch: number;
  clientSequence: number;
  createdAt: string;
  type: string;
  aggregateId: string;
  expectedVersion: number;
  payload: Record<string, unknown>;
}
export interface Change {
  cursor: string;
  event: DomainEvent;
}

export const stationSchema = z.object({
  id: uuid,
  name: z.string(),
  version: z.number().int().positive(),
});
export const deviceSchema = z.object({
  id: uuid,
  name: z.string(),
  version: z.number().int().positive(),
  revokedAt: z.iso.datetime().nullable(),
  activationExpiresAt: z.iso.datetime().nullable(),
  printAgent: z.boolean(),
  stationIds: z.array(uuid),
});
export type Device = z.infer<typeof deviceSchema>;
export type Station = z.infer<typeof stationSchema>;
export const createDeviceActivationSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    stationIds: z.array(uuid).min(1).max(20),
    expiresAt: z.iso.datetime(),
    key: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    deviceId: uuid.optional(),
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict()
  .refine(
    (input) => Boolean(input.deviceId) === Boolean(input.expectedVersion),
    "An existing device requires its expectedVersion",
  );
export const deviceActivationKeySchema = z
  .object({ key: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/) })
  .strict();
export const deviceActivationSchema = z.object({
  tenantId: uuid,
  outletId: uuid,
  deviceId: uuid,
  displayName: z.string(),
  expiresAt: z.iso.datetime(),
});
export const printerTransportSchema = z.enum(["network", "usb", "bluetooth"]);
export type PrinterTransport = z.infer<typeof printerTransportSchema>;
export const stationPrinterSchema = z.object({
  id: uuid,
  stationId: uuid,
  stationName: z.string(),
  agentDeviceId: uuid,
  agentDeviceName: z.string(),
  printerName: z.string(),
  transport: printerTransportSchema,
  enabled: z.boolean(),
  version: z.number().int().positive(),
  lastJobStatus: z
    .enum(["queued", "claimed", "printed", "failed", "uncertain"])
    .nullable(),
  lastFailure: z.string().nullable(),
});
export type StationPrinter = z.infer<typeof stationPrinterSchema>;
export const configureStationPrinterSchema = z
  .object({
    expectedVersion: z.number().int().positive().optional(),
    agentDeviceId: uuid,
    printerName: z.string().trim().min(1).max(200),
    transport: printerTransportSchema,
    enabled: z.boolean(),
  })
  .strict();
export type ConfigureStationPrinter = z.infer<
  typeof configureStationPrinterSchema
>;
export const printJobSchema = z.object({
  id: uuid,
  printerName: z.string(),
  transport: printerTransportSchema,
  ticket: z.object({
    ticketId: uuid,
    orderId: uuid,
    orderNumber: z.string(),
    stationId: uuid,
    stationName: z.string(),
    createdAt: z.iso.datetime(),
    items: z.array(
      z.object({
        name: z.string(),
        quantity: z.number().int().positive(),
        notes: z.string(),
      }),
    ),
  }),
});
export type PrintJob = z.infer<typeof printJobSchema>;
export const completePrintJobSchema = z
  .object({
    status: z.enum(["printed", "failed", "uncertain"]),
    failureReason: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine(
    (value) =>
      !["failed", "uncertain"].includes(value.status) ||
      Boolean(value.failureReason),
    "A failure reason is required when printing fails or is uncertain",
  );
export type CompletePrintJob = z.infer<typeof completePrintJobSchema>;

export const tokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});
export type AuthTokens = z.infer<typeof tokensSchema>;
export const managerWorkspaceSchema = z
  .object({
    challengeToken: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    tenantId: uuid,
    tenantName: z.string(),
    outletId: uuid,
    outletName: z.string(),
  })
  .strict();
export const managerLoginResultSchema = z.union([
  tokensSchema,
  z
    .object({
      selectionRequired: z.literal(true),
      workspaces: z.array(managerWorkspaceSchema).min(2),
    })
    .strict(),
]);
export type ManagerWorkspace = z.infer<typeof managerWorkspaceSchema>;
export type ManagerLoginResult = z.infer<typeof managerLoginResultSchema>;
export const principalSchema = z.object({
  tenantId: uuid,
  outletId: uuid,
  actorId: uuid,
  permissions: z.array(z.string()),
  deviceId: uuid.optional(),
  stationIds: z.array(uuid).optional(),
  activationExpiresAt: z.iso.datetime().nullable().optional(),
});
export const planTierSchema = z.enum(["free", "base"]);
export type PlanTier = z.infer<typeof planTierSchema>;
export const billingCycleSchema = z.enum(["monthly", "yearly"]);
export type BillingCycle = z.infer<typeof billingCycleSchema>;

export const PLAN_PRICING = {
  baseMonthlyMinor: 1000, // $10/mo
  addonUserMinor: 500, // $5/mo per extra user
  addonScreenMinor: 800, // $8/mo per extra screen/device
  addonOutletMinor: 1000, // $10/mo per extra outlet
  yearlyMonthsBilled: 10, // 10 months billed per year (2 months free)
  freeLimits: { maxOutlets: 1, maxUsers: 1, maxScreens: 1 },
  baseLimits: { maxOutlets: 1, maxUsers: 2, maxScreens: 2 },
} as const;

export const platformPricingSchema = z
  .object({
    baseMonthlyMinor: z.number().int().min(0).max(10000000),
    addonUserMinor: z.number().int().min(0).max(10000000),
    addonScreenMinor: z.number().int().min(0).max(10000000),
    addonOutletMinor: z.number().int().min(0).max(10000000),
    yearlyMonthsBilled: z.number().int().min(1).max(12),
  })
  .strict();
export type PlatformPricing = z.infer<typeof platformPricingSchema>;

export const tenantPlanInputSchema = z
  .object({
    planTier: planTierSchema,
    billingCycle: billingCycleSchema.default("monthly"),
    extraUsers: z.number().int().min(0).max(500).default(0),
    extraScreens: z.number().int().min(0).max(500).default(0),
    extraOutlets: z.number().int().min(0).max(200).default(0),
  })
  .strict();
export type TenantPlanInput = z.infer<typeof tenantPlanInputSchema>;

export const tenantEntitlementsSchema = z.object({
  planTier: planTierSchema,
  billingCycle: billingCycleSchema,
  extraUsers: z.number().int().nonnegative(),
  extraScreens: z.number().int().nonnegative(),
  extraOutlets: z.number().int().nonnegative(),
  monthlyPriceMinor: z.number().int().nonnegative(),
  yearlyPriceMinor: z.number().int().nonnegative(),
  billedPriceMinor: z.number().int().nonnegative(),
  currency: z.literal("USD"),
  pricing: platformPricingSchema,
  limits: z.object({
    maxOutlets: z.number().int().positive(),
    maxUsers: z.number().int().positive(),
    maxScreens: z.number().int().positive(),
  }),
  usage: z.object({
    outlets: z.number().int().nonnegative(),
    users: z.number().int().nonnegative(),
    screens: z.number().int().nonnegative(),
  }),
  features: z.object({
    orderTillOnly: z.boolean(),
    menu: z.boolean(),
    orders: z.boolean(),
    stations: z.boolean(),
    inventory: z.boolean(),
    staff: z.boolean(),
    profit: z.boolean(),
    printing: z.boolean(),
    kdsWorkspace: z.boolean(),
  }),
});
export type TenantEntitlements = z.infer<typeof tenantEntitlementsSchema>;

export function computeTenantEntitlements(
  plan: {
    planTier: PlanTier;
    billingCycle?: BillingCycle;
    extraUsers?: number;
    extraScreens?: number;
    extraOutlets?: number;
  },
  usage: { outlets: number; users: number; screens: number } = {
    outlets: 0,
    users: 0,
    screens: 0,
  },
  pricingOverride?: Partial<PlatformPricing>,
): TenantEntitlements {
  const pricing: PlatformPricing = {
    baseMonthlyMinor:
      pricingOverride?.baseMonthlyMinor ?? PLAN_PRICING.baseMonthlyMinor,
    addonUserMinor:
      pricingOverride?.addonUserMinor ?? PLAN_PRICING.addonUserMinor,
    addonScreenMinor:
      pricingOverride?.addonScreenMinor ?? PLAN_PRICING.addonScreenMinor,
    addonOutletMinor:
      pricingOverride?.addonOutletMinor ?? PLAN_PRICING.addonOutletMinor,
    yearlyMonthsBilled:
      pricingOverride?.yearlyMonthsBilled ?? PLAN_PRICING.yearlyMonthsBilled,
  };
  const isFree = plan.planTier === "free";
  const billingCycle: BillingCycle =
    plan.billingCycle === "yearly" ? "yearly" : "monthly";
  const extraUsers = isFree ? 0 : Math.max(0, Math.floor(plan.extraUsers ?? 0));
  const extraScreens = isFree
    ? 0
    : Math.max(0, Math.floor(plan.extraScreens ?? 0));
  const extraOutlets = isFree
    ? 0
    : Math.max(0, Math.floor(plan.extraOutlets ?? 0));

  const limits = isFree
    ? { ...PLAN_PRICING.freeLimits }
    : {
        maxOutlets: PLAN_PRICING.baseLimits.maxOutlets + extraOutlets,
        maxUsers: PLAN_PRICING.baseLimits.maxUsers + extraUsers,
        maxScreens: PLAN_PRICING.baseLimits.maxScreens + extraScreens,
      };

  const monthlyPriceMinor = isFree
    ? 0
    : pricing.baseMonthlyMinor +
      extraUsers * pricing.addonUserMinor +
      extraScreens * pricing.addonScreenMinor +
      extraOutlets * pricing.addonOutletMinor;

  const yearlyPriceMinor = monthlyPriceMinor * pricing.yearlyMonthsBilled;
  const billedPriceMinor =
    billingCycle === "yearly" ? yearlyPriceMinor : monthlyPriceMinor;

  return {
    planTier: plan.planTier,
    billingCycle,
    extraUsers,
    extraScreens,
    extraOutlets,
    monthlyPriceMinor,
    yearlyPriceMinor,
    billedPriceMinor,
    currency: "USD",
    pricing,
    limits,
    usage,
    features: {
      orderTillOnly: isFree,
      menu: true,
      orders: true,
      stations: !isFree,
      inventory: !isFree,
      staff: !isFree,
      profit: !isFree,
      printing: !isFree,
      kdsWorkspace: !isFree,
    },
  };
}

export const sessionContextSchema = z.object({
  principal: principalSchema,
  outlet: z.object({ id: uuid, name: z.string() }),
  authority: z.object({
    nodeId: z.string(),
    epoch: z.number().int().positive(),
    mode: z.enum(["cloud_primary", "edge_primary"]),
  }),
  server: z.object({
    nodeId: z.string(),
    role: z.enum(["cloud", "edge"]),
    canWrite: z.boolean(),
  }),
  entitlements: tenantEntitlementsSchema.optional(),
});
export type SessionContext = z.infer<typeof sessionContextSchema>;
export const menuExtraSchema = z.object({
  id: uuid,
  name: z.string(),
  priceMinor: z.number().int().nonnegative(),
  active: z.boolean(),
});
export const menuRecipeItemSchema = z.object({
  inventoryItemId: uuid,
  quantityPerUnit: z.number().positive(),
  inventoryItemName: z.string().optional(),
  unit: z.string().optional(),
  unitCostMinor: z.number().int().nonnegative().optional(),
});
export type MenuExtra = z.infer<typeof menuExtraSchema>;
export type MenuRecipeItem = z.infer<typeof menuRecipeItemSchema>;

export const menuItemSchema = z.object({
  active: z.boolean(),
  id: uuid,
  name: z.string(),
  priceMinor: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  stationId: uuid,
  version: z.number().int().positive(),
  minPrepMinutes: z.number().int().nonnegative().nullable().optional(),
  maxPrepMinutes: z.number().int().nonnegative().nullable().optional(),
  trackInventory: z.boolean().optional(),
  costMinor: z.number().int().nonnegative().optional(),
  extras: z.array(menuExtraSchema).optional(),
  recipe: z.array(menuRecipeItemSchema).optional(),
});
export const kitchenTicketSchema = z.object({
  id: uuid,
  orderId: uuid,
  stationId: uuid,
  itemId: uuid,
  name: z.string(),
  quantity: z.number().int().positive(),
  notes: z.string(),
  status: kitchenStatusSchema,
  version: z.number().int().positive(),
  startedAt: z.iso.datetime().nullable(),
  bumpedAt: z.iso.datetime().nullable(),
  recalledAt: z.iso.datetime().nullable(),
});
export type MenuItem = z.infer<typeof menuItemSchema>;
export type KitchenTicket = z.infer<typeof kitchenTicketSchema>;

const nameSchema = z.string().trim().min(1).max(100);
const lineSchema = z
  .object({
    id: uuid,
    menuItemId: uuid,
    quantity: z.number().int().min(1).max(100),
    notes: z.string().max(500).default(""),
  })
  .strict();
export const createStationSchema = z
  .object({ id: uuid, name: nameSchema })
  .strict();
export const updateStationSchema = z
  .object({ expectedVersion: z.number().int().positive(), name: nameSchema })
  .strict();
const menuExtraInputSchema = z
  .object({
    id: uuid.optional(),
    name: nameSchema,
    priceMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    active: z.boolean().default(true),
  })
  .strict();

const menuRecipeInputSchema = z
  .object({
    inventoryItemId: uuid,
    quantityPerUnit: z.number().positive().max(100000),
  })
  .strict();

const catalogFields = {
  name: nameSchema,
  stationId: uuid.optional(),
  priceMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().regex(/^[A-Z]{3}$/),
  minPrepMinutes: z.number().int().min(0).max(600).nullable().optional(),
  maxPrepMinutes: z.number().int().min(0).max(600).nullable().optional(),
  trackInventory: z.boolean().optional(),
  costMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  extras: z.array(menuExtraInputSchema).max(30).optional(),
  recipe: z.array(menuRecipeInputSchema).max(30).optional(),
};
export const createMenuItemSchema = z
  .object({ id: uuid, ...catalogFields })
  .strict();
export const updateMenuItemSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    ...catalogFields,
    active: z.boolean(),
  })
  .strict();
export const createStaffSchema = z
  .object({
    email: z.email().transform((s) => s.toLowerCase()),
    password: z.string().min(12).max(256),
    bundle: z.enum(["cashier", "cook", "manager"]),
    monthlySalaryMinor: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    salaryCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
    outletIds: z.array(uuid).min(1).max(50).optional(),
  })
  .strict();
export const updateStaffSchema = z
  .object({
    bundle: z.enum(["cashier", "cook", "manager"]).optional(),
    monthlySalaryMinor: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    salaryCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
    outletIds: z.array(uuid).min(1).max(50).optional(),
    disabled: z.boolean().optional(),
  })
  .strict();

export const inventoryItemSchema = z.object({
  id: uuid,
  name: z.string(),
  sku: z.string(),
  unit: z.string(),
  stockQuantity: z.number(),
  unitCostMinor: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  lowStockThreshold: z.number(),
  active: z.boolean(),
});
export type InventoryItem = z.infer<typeof inventoryItemSchema>;

export const createInventoryItemSchema = z
  .object({
    id: uuid.optional(),
    name: nameSchema,
    sku: z.string().trim().max(64).default(""),
    unit: z.string().trim().min(1).max(32).default("pcs"),
    stockQuantity: z.number().min(0).max(10000000).default(0),
    unitCostMinor: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .default(0),
    currency: z.string().regex(/^[A-Z]{3}$/).default("USD"),
    lowStockThreshold: z.number().min(0).max(10000000).default(5),
  })
  .strict();

export const updateInventoryItemSchema = z
  .object({
    name: nameSchema.optional(),
    sku: z.string().trim().max(64).optional(),
    unit: z.string().trim().min(1).max(32).optional(),
    stockQuantity: z.number().min(0).max(10000000).optional(),
    unitCostMinor: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    lowStockThreshold: z.number().min(0).max(10000000).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const adjustInventoryStockSchema = z
  .object({
    delta: z.number().min(-1000000).max(1000000),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

export const profitReportSchema = z.object({
  period: z.enum(["today", "week", "month", "all"]),
  currency: z.string(),
  orderCount: z.number().int().nonnegative(),
  cancelledOrderCount: z.number().int().nonnegative(),
  grossSalesMinor: z.number().int(),
  cogsMinor: z.number().int(),
  grossProfitMinor: z.number().int(),
  salariesMinor: z.number().int(),
  netProfitMinor: z.number().int(),
  grossMarginPct: z.number(),
  netMarginPct: z.number(),
  activeStaffCount: z.number().int().nonnegative(),
  topItems: z.array(
    z.object({
      menuItemId: z.string(),
      name: z.string(),
      quantitySold: z.number().int().nonnegative(),
      revenueMinor: z.number().int(),
      cogsMinor: z.number().int(),
      profitMinor: z.number().int(),
    }),
  ),
});
export type ProfitReport = z.infer<typeof profitReportSchema>;
const assignedStations = z
  .array(uuid)
  .min(1)
  .max(20)
  .refine((ids) => new Set(ids).size === ids.length, "Duplicate stations");
export const createPairingSchema = z
  .object({
    id: uuid,
    name: nameSchema,
    code: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    stationIds: assignedStations,
  })
  .strict();
export const claimPairingSchema = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    credential: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
  })
  .strict();
export const amendOrderSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    items: z.array(lineSchema).min(1).max(100),
  })
  .strict()
  .refine(
    (v) => new Set(v.items.map((i) => i.id)).size === v.items.length,
    "Duplicate order line IDs",
  );
export const cancelOrderSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const orderSummarySchema = z.object({
  id: uuid,
  status: orderStatusSchema,
  version: z.number().int().positive(),
  totalMinor: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export const orderViewSchema = orderSummarySchema.extend({
  orderNumber: z.string(),
  paymentStatus: z.enum(["unpaid", "partial", "paid", "refunded"]),
  type: z.enum(["dine_in", "takeaway", "delivery"]),
  paymentPolicy: z.enum(["pay_at_counter", "pay_later"]),
  items: z.array(
    z.object({
      id: uuid,
      menuItemId: uuid,
      stationId: uuid,
      name: z.string(),
      priceMinor: z.number().int().nonnegative(),
      quantity: z.number().int().positive(),
      notes: z.string(),
    }),
  ),
});
export type OrderView = z.infer<typeof orderViewSchema>;

// Version 1 deliberately queues only order and kitchen commands, never credentials
// or administrative changes. The session remains the source of authorization.
export const syncCursorSchema = z
  .string()
  .regex(/^\d{1,19}$/)
  .refine(
    (value) => BigInt(value) <= 9223372036854775807n,
    "Cursor exceeds supported range",
  );
export const pendingOperationSchema = z
  .object({
    operationId: uuid,
    deviceId: uuid,
    outletId: uuid,
    authorityEpoch: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    clientSequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    createdAt: z.iso.datetime(),
    type: z.enum([
      "order.create",
      "order.submit",
      "order.amend",
      "order.cancel",
      "kitchen.item.start",
      "kitchen.item.bump",
      "kitchen.item.recall",
    ]),
    aggregateId: uuid,
    expectedVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();
export const syncPushSchema = z
  .object({
    protocolVersion: z.literal(1),
    operation: pendingOperationSchema,
  })
  .strict();
export const syncReceiptSchema = z.object({
  protocolVersion: z.literal(1),
  operationId: uuid,
  status: z.enum([
    "applied",
    "already_applied",
    "rejected",
    "needs_resolution",
  ]),
  result: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});
export type SyncReceipt = z.infer<typeof syncReceiptSchema>;
export const syncSnapshotSchema = z.object({
  protocolVersion: z.literal(1),
  cursor: syncCursorSchema,
  context: sessionContextSchema,
  menu: z.array(menuItemSchema),
  tickets: z.array(kitchenTicketSchema),
  recentOrders: z.array(orderSummarySchema),
  orders: z.array(orderViewSchema).max(100).default([]),
});
export type SyncSnapshot = z.infer<typeof syncSnapshotSchema>;
export const syncPullSchema = z.object({
  changes: z.array(z.object({ cursor: syncCursorSchema, event: eventSchema })),
  cursor: syncCursorSchema,
  hasMore: z.boolean(),
});

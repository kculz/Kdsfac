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
export const createOutletSchema = z
  .object({ name: z.string().min(1).max(100) })
  .strict();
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
  stationIds: z.array(uuid),
});
export type Device = z.infer<typeof deviceSchema>;
export type Station = z.infer<typeof stationSchema>;

export const tokensSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});
export type AuthTokens = z.infer<typeof tokensSchema>;
export const principalSchema = z.object({
  tenantId: uuid,
  outletId: uuid,
  actorId: uuid,
  permissions: z.array(z.string()),
  deviceId: uuid.optional(),
  stationIds: z.array(uuid).optional(),
});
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
});
export type SessionContext = z.infer<typeof sessionContextSchema>;
export const menuItemSchema = z.object({
  active: z.boolean(),
  id: uuid,
  name: z.string(),
  priceMinor: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  stationId: uuid,
  version: z.number().int().positive(),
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
const catalogFields = {
  name: nameSchema,
  stationId: uuid,
  priceMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().regex(/^[A-Z]{3}$/),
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
  })
  .strict();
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

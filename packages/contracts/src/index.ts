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

export const stationSchema = z.object({ id: uuid, name: z.string() });
export const deviceSchema = z.object({
  id: uuid,
  name: z.string(),
  version: z.number().int().positive(),
  revokedAt: z.iso.datetime().nullable(),
  stationIds: z.array(uuid),
});
export type Device = z.infer<typeof deviceSchema>;
export type Station = z.infer<typeof stationSchema>;

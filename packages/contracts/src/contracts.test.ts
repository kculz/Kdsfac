import { it, expect } from "vitest";
import { createDeviceActivationSchema, createOrderSchema } from "./index.js";

it("rejects forged totals and unsupported payment policy", () => {
  expect(
    createOrderSchema.safeParse({
      id: crypto.randomUUID(),
      type: "takeaway",
      paymentPolicy: "pay_before_prepare",
      items: [],
      totalMinor: 1,
    }).success,
  ).toBe(false);
});

it("requires a version when renewing an existing desktop activation", () => {
  const activation = {
    name: "Kitchen desktop",
    stationIds: [crypto.randomUUID()],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    key: "a".repeat(43),
  };
  expect(createDeviceActivationSchema.safeParse(activation).success).toBe(true);
  expect(
    createDeviceActivationSchema.safeParse({
      ...activation,
      deviceId: crypto.randomUUID(),
    }).success,
  ).toBe(false);
  expect(
    createDeviceActivationSchema.safeParse({
      ...activation,
      deviceId: crypto.randomUUID(),
      expectedVersion: 1,
    }).success,
  ).toBe(true);
});

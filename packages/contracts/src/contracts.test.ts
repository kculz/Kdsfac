import { it, expect } from "vitest";
import { createOrderSchema } from "./index.js";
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

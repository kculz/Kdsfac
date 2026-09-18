import { describe, it, expect } from "vitest";
import { assertVersion, bumpState, totalMinor } from "./index.js";
describe("domain invariants", () => {
  it("rejects stale commands and repeated bump", () => {
    expect(() => assertVersion(2, 1)).toThrow();
    expect(() => bumpState("bumped")).toThrow();
    expect(bumpState("queued")).toBe("bumped");
  });
  it("calculates integer amounts and rejects overflow", () => {
    expect(totalMinor([{ price: 125, quantity: 3 }])).toBe(375);
    expect(() =>
      totalMinor([{ price: Number.MAX_SAFE_INTEGER, quantity: 2 }]),
    ).toThrow();
  });
});

import { kitchenTransition, type KitchenAction } from "./index.js";
it.each([
  ["queued", "start", "preparing"],
  ["recalled", "start", "preparing"],
  ["queued", "bump", "bumped"],
  ["preparing", "bump", "bumped"],
  ["recalled", "bump", "bumped"],
  ["bumped", "recall", "recalled"],
] as const)("allows %s → %s → %s", (from, action, to) => {
  expect(kitchenTransition(from, action)).toBe(to);
});
it.each([
  ["preparing", "start"],
  ["bumped", "start"],
  ["bumped", "bump"],
  ["queued", "recall"],
  ["preparing", "recall"],
  ["recalled", "recall"],
] as const)("rejects %s → %s", (from, action) => {
  expect(() => kitchenTransition(from, action as KitchenAction)).toThrow();
});

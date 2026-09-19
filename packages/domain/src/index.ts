export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 409,
    public details?: unknown,
  ) {
    super(message);
  }
}
export function assertVersion(current: number, expected: number) {
  if (current !== expected)
    throw new DomainError(
      "VERSION_CONFLICT",
      "Entity changed on another display",
      409,
      { currentVersion: current },
    );
}
export type KitchenState = "queued" | "preparing" | "bumped" | "recalled";
export type KitchenAction = "start" | "bump" | "recall";
export function kitchenTransition(
  state: string,
  action: KitchenAction,
): KitchenState {
  const transitions: Record<
    KitchenAction,
    { from: readonly string[]; to: KitchenState }
  > = {
    start: { from: ["queued", "recalled"], to: "preparing" },
    bump: { from: ["queued", "preparing", "recalled"], to: "bumped" },
    recall: { from: ["bumped"], to: "recalled" },
  };
  const rule = transitions[action];
  if (!rule.from.includes(state))
    throw new DomainError(
      "INVALID_TRANSITION",
      `Cannot ${action} a ${state} kitchen item`,
    );
  return rule.to;
}
export function bumpState(state: string): "bumped" {
  return kitchenTransition(state, "bump") as "bumped";
}
export function totalMinor(
  lines: { price: number; quantity: number }[],
): number {
  const total = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  if (!Number.isSafeInteger(total) || total < 0)
    throw new DomainError(
      "INVALID_TOTAL",
      "Order total exceeds supported amount",
      422,
    );
  return total;
}

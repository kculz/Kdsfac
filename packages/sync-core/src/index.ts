export type ReceiptStatus =
  | "applied"
  | "already_applied"
  | "rejected"
  | "needs_resolution";
export function retryDelay(attempt: number, random = Math.random): number {
  return (
    Math.min(30000, 500 * 2 ** Math.min(attempt, 6)) * (0.5 + random() / 2)
  );
}
export const CLIENT_COMPATIBILITY = {
  protocolVersion: 1,
  eventSchemaVersion: 1,
  minimumClientVersion: "0.1.0",
  receiptRetentionDays: 90,
} as const;

export interface VerifiedProviderEvent {
  provider: string;
  eventId: string;
  payload: unknown;
}
export interface NormalizedPaymentEvent {
  provider: string;
  eventId: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  status: "pending" | "confirmed" | "failed" | "refunded";
}
export interface PaymentProviderAdapter {
  provider: string;
  verifyWebhook(
    rawBody: Uint8Array,
    headers: Record<string, string>,
  ): Promise<VerifiedProviderEvent>;
  normalizeVerifiedEvent(event: VerifiedProviderEvent): NormalizedPaymentEvent;
}

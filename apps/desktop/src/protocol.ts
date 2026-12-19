import { z } from "zod";
import { loginSchema, kitchenActionSchema, uuid } from "@kdsfac/contracts";
import type { DurableView } from "@kdsfac/sync-client";
export const desktopRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status") }).strict(),
  z
    .object({
      type: z.literal("login"),
      input: loginSchema.pick({ email: true, password: true }),
    })
    .strict(),
  z
    .object({
      type: z.literal("activate"),
      key: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    })
    .strict(),
  z
    .object({
      type: z.literal("kitchen"),
      id: uuid,
      action: kitchenActionSchema,
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
  z.object({ type: z.literal("retry"), operationId: uuid }).strict(),
  z.object({ type: z.literal("remove"), operationId: uuid }).strict(),
  z.object({ type: z.literal("recover") }).strict(),
  z.object({ type: z.literal("logout") }).strict(),
  z.object({ type: z.literal("forget") }).strict(),
]);
export type DesktopRequest = z.infer<typeof desktopRequest>;
export interface DesktopState {
  apiOrigin: string;
  activation: { displayName: string; expiresAt: string | null } | null;
  phase: "activation" | "login" | "expired" | "ready";
  printStatus: string | null;
  view: Pick<
    DurableView,
    "context" | "tickets" | "queue" | "online" | "error"
  > | null;
}
export type DesktopResponse =
  | { ok: true; state: DesktopState }
  | { ok: false; message: string };
export interface DesktopBridge {
  invoke(request: DesktopRequest): Promise<DesktopResponse>;
}

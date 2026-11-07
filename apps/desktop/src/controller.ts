import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  ApiClient,
  ApiError,
  DurableSession,
  type DurableView,
} from "@kdsfac/sync-client";
import { SqliteStore } from "@kdsfac/client-data/sqlite";
import type { SessionContext } from "@kdsfac/contracts";
import type { DesktopRequest, DesktopState } from "./protocol.js";
import type { DeviceVault } from "./vault.js";

export function apiOrigin(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    throw new Error(
      "Use an HTTPS API origin, or HTTP on loopback for development",
    );
  return url.origin;
}
export class DesktopController {
  private client: ApiClient;
  private session?: DurableSession;
  private context?: SessionContext;
  private remember = false;
  private credentialSaved = false;
  private lastView: DurableView | null = null;
  constructor(
    private origin: string,
    private dataPath: string,
    private vault: DeviceVault,
    fetcher: typeof fetch = fetch,
  ) {
    this.origin = apiOrigin(origin);
    this.client = new ApiClient(
      ((path, options) =>
        fetcher(new URL(String(path), this.origin), options)) as typeof fetch,
      () => this.clear(),
    );
  }
  private clear() {
    this.session?.close();
    this.session = undefined;
    this.context = undefined;
    this.lastView = null;
    this.credentialSaved = false;
  }
  private async enrolled(context: SessionContext) {
    if (!context.principal.permissions.includes("kitchen.read"))
      throw new ApiError(
        "NOT_AUTHORIZED",
        "This account needs kitchen access",
        403,
      );
    this.context = context;
    const p = context.principal;
    if (!p.deviceId) return;
    const scope = {
      tenantId: p.tenantId,
      outletId: p.outletId,
      actorId: p.actorId,
      deviceId: p.deviceId,
    };
    const key = createHash("sha256")
      .update(JSON.stringify(scope))
      .digest("hex");
    this.session?.close();
    this.session = new DurableSession(
      new SqliteStore(join(this.dataPath, "journals", key + ".sqlite"), scope),
      this.client,
      context,
    );
    this.lastView = await this.session.refresh();
    this.context = this.lastView.context;
    if (this.remember) await this.saveCredential();
  }
  private async saveCredential() {
    const p = this.context?.principal;
    if (!p?.deviceId)
      throw new Error("Enroll this display before saving its credential");
    await this.vault.save({
      apiOrigin: this.origin,
      tenantId: p.tenantId,
      outletId: p.outletId,
      credential: this.client.reconnectCredential(),
    });
    this.credentialSaved = true;
    this.remember = true;
  }

  private state(): DesktopState {
    const view = this.lastView;
    return {
      apiOrigin: this.origin,
      credentialSaved: this.credentialSaved,
      phase: this.session ? "ready" : this.context ? "pairing" : "signed_out",
      view: view
        ? {
            context: view.context,
            tickets: view.tickets,
            queue: view.queue,
            online: view.online,
            error: view.error,
          }
        : null,
    };
  }
  async execute(request: DesktopRequest): Promise<DesktopState> {
    try {
      if (request.type === "login") {
        this.clear();
        this.remember = request.remember;
        let credential = request.credential.trim();
        if (!credential && request.remember) {
          const saved = await this.vault.load();
          if (
            saved &&
            saved.apiOrigin === this.origin &&
            saved.tenantId === request.input.tenantId &&
            saved.outletId === request.input.outletId
          )
            credential = saved.credential;
        }
        await this.client.login(request.input, credential);
        try {
          await this.enrolled((await this.client.workspace()).context);
        } catch (error) {
          await this.client.logout().catch(() => {});
          throw error;
        }
      } else if (request.type === "remember") {
        await this.saveCredential();
      } else if (request.type === "pair") {
        if (!this.context)
          throw new Error("Sign in before pairing this display");
        if (!(await this.vault.available()))
          throw new Error(
            "Protected credential storage is unavailable; pairing was not attempted",
          );
        this.remember = request.remember;
        await this.enrolled((await this.client.pair(request.code)).context);
      } else if (request.type === "logout" || request.type === "forget") {
        try {
          await this.client.logout();
        } finally {
          this.clear();
          if (request.type === "forget") await this.vault.clear();
        }
      } else if (request.type === "status") {
        if (this.session) this.lastView = await this.session.refresh();
      } else {
        if (!this.session)
          throw new Error("Sign in and enroll this display first");
        try {
          if (request.type === "kitchen") {
            const p = this.lastView!.context.principal;
            if (!p.permissions.includes(`kitchen.${request.action}`))
              throw new ApiError(
                "NOT_AUTHORIZED",
                "Kitchen action is not permitted",
                403,
              );
            await this.session.command(
              `/kitchen/items/${request.id}/${request.action}`,
              { expectedVersion: request.expectedVersion },
              randomUUID(),
            );
          } else if (request.type === "retry")
            await this.session.retry(request.operationId);
          else if (request.type === "remove")
            await this.session.remove(request.operationId);
          else if (request.type === "recover") await this.session.recover();
        } finally {
          if (this.session) this.lastView = await this.session.view();
        }
      }
      return this.state();
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        await this.client.logout().catch(() => {});
        this.clear();
      }
      throw error;
    }
  }
  close() {
    this.clear();
  }
}

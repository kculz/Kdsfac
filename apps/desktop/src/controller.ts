import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  ApiClient,
  ApiError,
  DurableSession,
  type DurableView,
} from "@kdsfac/sync-client";
import { printJobSchema } from "@kdsfac/contracts";
import type { PrintJob } from "@kdsfac/contracts";
import { SqliteStore } from "@kdsfac/client-data/sqlite";
import type { SessionContext } from "@kdsfac/contracts";
import type { DesktopRequest, DesktopState } from "./protocol.js";
import type { DeviceVault, SavedDisplay } from "./vault.js";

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
  private activation?: SavedDisplay;
  private activationExpiredFromServer = false;
  private printStatus: string | null = null;
  private printAgentRegistered = false;
  private lastView: DurableView | null = null;
  constructor(
    private origin: string,
    private dataPath: string,
    private vault: DeviceVault,
    private printer: { print(job: PrintJob): Promise<void> },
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
    this.clearSession();
  }
  private clearSession() {
    this.session?.close();
    this.session = undefined;
    this.lastView = null;
    this.printStatus = null;
    this.printAgentRegistered = false;
  }
  private async restoreActivation() {
    if (this.activation) return;
    const saved = await this.vault.load();
    if (
      saved?.apiOrigin === this.origin &&
      saved.activationExpiresAt &&
      saved.displayName
    )
      this.activation = saved;
  }
  private activationExpired() {
    const expiresAt = this.activation?.activationExpiresAt;
    return (
      this.activationExpiredFromServer ||
      Boolean(expiresAt && Date.parse(expiresAt) <= Date.now())
    );
  }
  private async enrolled(context: SessionContext) {
    if (!context.principal.permissions.includes("kitchen.read"))
      throw new ApiError(
        "NOT_AUTHORIZED",
        "This account needs kitchen access",
        403,
      );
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
  }
  private state(): DesktopState {
    const view = this.lastView;
    const expired = this.activationExpired();
    return {
      apiOrigin: this.origin,
      activation: this.activation
        ? {
            displayName: this.activation.displayName ?? "KDS desktop",
            expiresAt: this.activation.activationExpiresAt ?? null,
          }
        : null,
      phase: expired
        ? "expired"
        : this.session
          ? "ready"
          : this.activation
            ? "login"
            : "activation",
      printStatus: this.printStatus,
      view:
        !expired && view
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
      if (request.type === "status") {
        await this.restoreActivation();
        if (this.activationExpired()) {
          this.activationExpiredFromServer = true;
          this.clearSession();
        } else if (this.session) {
          this.lastView = await this.session.refresh();
          if (this.lastView.context.server.canWrite)
            await this.printPendingJobs();
        }
      } else if (request.type === "activate") {
        if (!(await this.vault.available()))
          throw new Error(
            "Protected credential storage is unavailable; activation was not attempted",
          );
        this.clearSession();
        const result = await this.client.activate(request.key);
        const activation: SavedDisplay = {
          apiOrigin: this.origin,
          tenantId: result.tenantId,
          outletId: result.outletId,
          credential: request.key,
          displayName: result.displayName,
          activationExpiresAt: result.expiresAt,
        };
        await this.vault.save(activation);
        this.activation = activation;
        this.activationExpiredFromServer = false;
      } else if (request.type === "login") {
        await this.restoreActivation();
        if (!this.activation)
          throw new Error("Activate this desktop with a manager key first");
        if (this.activationExpired()) {
          this.activationExpiredFromServer = true;
          this.clearSession();
          return this.state();
        }
        await this.client.login(
          {
            tenantId: this.activation.tenantId,
            outletId: this.activation.outletId,
            ...request.input,
          },
          this.activation.credential,
        );
        try {
          await this.enrolled((await this.client.workspace()).context);
        } catch (error) {
          await this.client.logout().catch(() => {});
          throw error;
        }
      } else if (request.type === "logout" || request.type === "forget") {
        try {
          await this.client.logout();
        } finally {
          this.clearSession();
          if (request.type === "forget") {
            await this.vault.clear();
            this.activation = undefined;
            this.activationExpiredFromServer = false;
          }
        }
      } else if (this.activationExpired()) {
        this.activationExpiredFromServer = true;
        this.clearSession();
      } else {
        if (!this.session)
          throw new Error("Sign in to this activated desktop first");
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
      if (error instanceof ApiError && error.code === "ACTIVATION_EXPIRED") {
        this.activationExpiredFromServer = true;
        await this.client.logout().catch(() => {});
        this.clearSession();
      } else if (
        error instanceof ApiError &&
        [401, 403].includes(error.status) &&
        request.type !== "activate"
      ) {
        await this.client.logout().catch(() => {});
        this.clearSession();
      }
      throw error;
    }
  }
  close() {
    this.clearSession();
  }

  private async printPendingJobs() {
    const principal = this.lastView?.context.principal;
    if (!principal?.deviceId || !principal.stationIds?.length) return;
    if (!this.printAgentRegistered) {
      await this.client.request(
        "/printer/agent/register",
        {},
        randomUUID(),
        "POST",
      );
      this.printAgentRegistered = true;
    }
    const jobs = printJobSchema
      .array()
      .parse(await this.client.request("/printer/jobs"));
    for (const job of jobs) {
      let completion: {
        status: "printed" | "uncertain";
        failureReason?: string;
      };
      try {
        await this.printer.print(job);
        completion = { status: "printed" };
      } catch (error) {
        completion = {
          status: "uncertain",
          failureReason:
            (error instanceof Error
              ? error.message
              : "Local printing failed"
            ).slice(0, 500) || "Local printing failed",
        };
      }
      this.printStatus =
        completion.status === "printed"
          ? `Ticket ${job.ticket.orderNumber} sent to ${job.printerName}`
          : `Print uncertain for ticket ${job.ticket.orderNumber}: ${completion.failureReason}`;
      await this.client.request(
        `/printer/jobs/${job.id}/complete`,
        completion,
        undefined,
        "POST",
      );
    }
  }
}

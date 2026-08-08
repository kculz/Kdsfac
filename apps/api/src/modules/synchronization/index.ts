import { createHash, randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import type { DomainEvent } from "@kdsfac/contracts";
import { DomainError } from "@kdsfac/domain";
import type { Principal } from "../identity/index.js";
export interface CommandContext {
  principal: Principal;
  tx: Tx;
  requestId: string;
}
export class CommandService {
  constructor(
    private db: Database,
    private nodeId: string,
    private role: "edge" | "cloud",
    private refreshDeviceScope?: (p: Principal, tx: Tx) => Promise<Principal>,
  ) {}
  async run(...args: Parameters<CommandService["runWithReplay"]>) {
    return (await this.runWithReplay(...args)).result;
  }
  // Both HTTP commands and sync push share one receipt/fingerprint namespace.
  async runWithReplay(
    p: Principal,
    key: string,
    epoch: number,
    command: string,
    payload: unknown,
    requestId: string,
    work: (ctx: CommandContext) => Promise<unknown>,
  ) {
    const fingerprint = createHash("sha256")
      .update(
        canonical({ actor: p.actorId, device: p.deviceId, command, payload }),
      )
      .digest("hex");
    const outcome = await this.db.transaction(async (tx) => {
      // Outlet row lock serializes stream numbering and fences epoch changes. Never allocate a cursor from a nontransactional sequence.
      const [authority] = await this.db.rows(
        "SELECT * FROM outlet_authorities WHERE tenant_id=:tenant AND outlet_id=:outlet FOR UPDATE",
        { tenant: p.tenantId, outlet: p.outletId },
        tx,
      );
      if (
        !authority ||
        authority.authority_node_id !== this.nodeId ||
        authority.mode !== `${this.role}_primary` ||
        Number(authority.authority_epoch) !== epoch
      )
        throw new DomainError(
          "OUTLET_AUTHORITY_CHANGED",
          "Contact the current outlet authority",
        );
      // Management mutations use this same authority lock. Refresh device scope only after acquiring it.
      if (p.deviceId) {
        if (!this.refreshDeviceScope)
          throw new DomainError(
            "NOT_AUTHORIZED",
            "Device scope validator is required",
            403,
          );
        p = await this.refreshDeviceScope(p, tx);
      }
      const [previous] = await this.db.rows(
        "SELECT * FROM client_operations WHERE tenant_id=:tenant AND outlet_id=:outlet AND id=:key",
        { tenant: p.tenantId, outlet: p.outletId, key },
        tx,
      );
      if (previous) {
        if (previous.fingerprint !== fingerprint)
          throw new DomainError(
            "IDEMPOTENCY_KEY_REUSED",
            "Operation ID was used for a different command",
          );
        return { result: previous.result_json, replayed: true };
      }
      await this.db.exec("SAVEPOINT command_work", {}, tx);
      let result: unknown;
      try {
        result = await work({ principal: p, tx, requestId });
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        await this.db.exec("ROLLBACK TO SAVEPOINT command_work", {}, tx);
        result = {
          __rejected: true,
          code: error.code,
          message: error.message,
          status: error.status,
          details: error.details,
        };
        await this.db.exec(
          `INSERT INTO audit_logs(id,tenant_id,outlet_id,actor_id,action,aggregate_id,request_id,payload) VALUES (:id,:tenant,:outlet,:actor,:action,:aggregate,:request,CAST(:payload AS jsonb))`,
          {
            id: randomUUID(),
            tenant: p.tenantId,
            outlet: p.outletId,
            actor: p.actorId,
            action: command + ".rejected",
            aggregate: key,
            request: requestId,
            payload: JSON.stringify({ code: error.code }),
          },
          tx,
        );
      }
      await this.db.exec(
        `INSERT INTO client_operations(id,tenant_id,outlet_id,actor_id,authority_epoch,fingerprint,result_json) VALUES (:key,:tenant,:outlet,:actor,:epoch,:fingerprint,CAST(:result AS jsonb))`,
        {
          key,
          tenant: p.tenantId,
          outlet: p.outletId,
          actor: p.actorId,
          epoch,
          fingerprint,
          result: JSON.stringify(result),
        },
        tx,
      );
      return { result, replayed: false };
    });
    const rejected = outcome.result as {
      __rejected?: boolean;
      code: string;
      message: string;
      status: number;
      details?: unknown;
    };
    if (rejected?.__rejected)
      throw new DomainError(
        rejected.code,
        rejected.message,
        rejected.status,
        rejected.details,
      );
    return outcome;
  }
  async event(
    ctx: CommandContext,
    type: string,
    aggregateId: string,
    version: number,
    payload: Record<string, unknown>,
  ) {
    const p = ctx.principal;
    const [stream] = await this.db.rows(
      "UPDATE outlet_authorities SET stream_sequence=stream_sequence+1 WHERE tenant_id=:tenant AND outlet_id=:outlet RETURNING stream_sequence",
      { tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    const event: DomainEvent = {
      eventId: randomUUID(),
      schemaVersion: 1,
      type,
      tenantId: p.tenantId,
      outletId: p.outletId,
      aggregateType: type.split(".")[0]!,
      aggregateId,
      aggregateVersion: version,
      occurredAt: new Date().toISOString(),
      correlationId: ctx.requestId,
      payload,
    };
    const args = {
      tenant: p.tenantId,
      outlet: p.outletId,
      eventId: event.eventId,
      sequence: stream!.stream_sequence,
      event: JSON.stringify(event),
      actor: p.actorId,
      type,
      aggregateId,
      request: ctx.requestId,
      payload: JSON.stringify(payload),
    };
    await this.db.exec(
      `INSERT INTO entity_changes(tenant_id,outlet_id,sequence,event_id,event_json) VALUES (:tenant,:outlet,:sequence,:eventId,CAST(:event AS jsonb)); INSERT INTO outbox_events(id,tenant_id,outlet_id,event_json) VALUES (:eventId,:tenant,:outlet,CAST(:event AS jsonb)); INSERT INTO audit_logs(id,tenant_id,outlet_id,actor_id,action,aggregate_id,request_id,payload) VALUES (:eventId,:tenant,:outlet,:actor,:type,:aggregateId,:request,CAST(:payload AS jsonb))`,
      args,
      ctx.tx,
    );
  }
  async snapshot<T>(
    p: Principal,
    read: (p: Principal, tx: Tx, cursor: string) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      // Every outlet mutation takes FOR UPDATE on this row. Keep the view and
      // watermark consistent, including device reassignment/revocation.
      const [authority] = await this.db.rows(
        "SELECT stream_sequence::text AS cursor FROM outlet_authorities WHERE tenant_id=:tenant AND outlet_id=:outlet FOR SHARE",
        { tenant: p.tenantId, outlet: p.outletId },
        tx,
      );
      if (!authority)
        throw new DomainError(
          "OUTLET_UNAVAILABLE",
          "Outlet authority unavailable",
          503,
        );
      if (p.deviceId) {
        if (!this.refreshDeviceScope)
          throw new DomainError(
            "NOT_AUTHORIZED",
            "Device scope validator required",
            403,
          );
        p = await this.refreshDeviceScope(p, tx);
      }
      return read(p, tx, authority.cursor);
    });
  }
  async pull(p: Principal, cursor: string, limit = 100) {
    // Full events require an outlet-wide permission. Assigned kitchen displays receive only invalidation hints and refetch scoped tickets.
    if (!p.permissions.includes("orders.read"))
      throw new DomainError(
        "NOT_AUTHORIZED",
        "Outlet-wide change feed requires orders.read",
        403,
      );
    if (!/^\d+$/.test(cursor) || BigInt(cursor) > 9223372036854775807n)
      throw new DomainError("INVALID_CURSOR", "Invalid sync cursor", 400);
    const [authority] = await this.db.rows(
      "SELECT stream_sequence::text AS cursor FROM outlet_authorities WHERE tenant_id=:tenant AND outlet_id=:outlet",
      { tenant: p.tenantId, outlet: p.outletId },
    );
    if (!authority || BigInt(cursor) > BigInt(authority.cursor))
      throw new DomainError(
        "SYNC_SNAPSHOT_REQUIRED",
        "Cursor is ahead of this outlet; load a snapshot",
        409,
      );
    const changes = await this.db.rows(
      "SELECT sequence::text AS cursor,event_json AS event FROM entity_changes WHERE tenant_id=:tenant AND outlet_id=:outlet AND sequence>CAST(:cursor AS bigint) ORDER BY sequence LIMIT :limit",
      { tenant: p.tenantId, outlet: p.outletId, cursor, limit },
    );
    return {
      changes,
      cursor: changes.at(-1)?.cursor ?? cursor,
      hasMore: changes.length === limit,
    };
  }
}

function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const obj = value as Record<string, unknown>;
  return (
    "{" +
    Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + canonical(obj[k]))
      .join(",") +
    "}"
  );
}

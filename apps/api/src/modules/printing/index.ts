import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import { assertVersion, DomainError } from "@kdsfac/domain";
import {
  printJobSchema,
  type CompletePrintJob,
  type ConfigureStationPrinter,
  type PrintJob,
} from "@kdsfac/contracts";
import type { Principal } from "../identity/index.js";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";

export class PrintingService {
  constructor(
    private db: Database,
    private commands: CommandService,
    private nodeId: string,
    private role: "edge" | "cloud",
  ) {}

  async list(p: Principal) {
    return this.db.transaction(async (tx) => {
      if (await this.isAuthority(p, tx)) await this.expireClaims(p, tx);
      return this.db.rows(
        `SELECT sp.id,sp.station_id AS "stationId",s.name AS "stationName",
          sp.agent_device_id AS "agentDeviceId",d.name AS "agentDeviceName",
          sp.printer_name AS "printerName",sp.transport,sp.enabled,sp.version,
          CASE WHEN recent.status='claimed' AND recent.claim_until<now()
            THEN 'uncertain' ELSE recent.status END AS "lastJobStatus",
          CASE WHEN recent.status='claimed' AND recent.claim_until<now()
            THEN COALESCE(recent.failure_reason,'The print agent lease expired; verify printer output before reprinting')
            ELSE recent.failure_reason END AS "lastFailure"
        FROM station_printers sp
        JOIN stations s ON s.id=sp.station_id AND s.tenant_id=sp.tenant_id AND s.outlet_id=sp.outlet_id
        JOIN devices d ON d.id=sp.agent_device_id AND d.tenant_id=sp.tenant_id AND d.outlet_id=sp.outlet_id
        LEFT JOIN LATERAL (
          SELECT j.status,j.failure_reason,j.claim_until FROM kitchen_print_jobs j
          WHERE j.printer_id=sp.id ORDER BY j.created_at DESC,j.id DESC LIMIT 1
        ) recent ON true
        WHERE sp.tenant_id=:tenant AND sp.outlet_id=:outlet
        ORDER BY s.name,sp.id`,
        { tenant: p.tenantId, outlet: p.outletId },
        tx,
      );
    });
  }

  async configure(
    ctx: CommandContext,
    stationId: string,
    input: ConfigureStationPrinter,
  ) {
    const p = ctx.principal;
    const [station] = await this.db.rows(
      "SELECT id FROM stations WHERE id=:station AND tenant_id=:tenant AND outlet_id=:outlet",
      { station: stationId, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!station)
      throw new DomainError("NOT_FOUND", "Station unavailable", 404);
    const [device] = await this.db.rows(
      "SELECT id FROM devices d WHERE d.id=:device AND d.tenant_id=:tenant AND d.outlet_id=:outlet AND d.revoked_at IS NULL AND d.print_agent_enabled AND EXISTS (SELECT 1 FROM device_station_assignments a WHERE a.device_id=d.id AND a.tenant_id=d.tenant_id AND a.outlet_id=d.outlet_id AND a.station_id=:station)",
      {
        device: input.agentDeviceId,
        station: stationId,
        tenant: p.tenantId,
        outlet: p.outletId,
      },
      ctx.tx,
    );
    if (!device)
      throw new DomainError(
        "NOT_AUTHORIZED",
        "The print agent must be active and assigned to this station",
        403,
      );
    const [existing] = await this.db.rows(
      "SELECT id,version FROM station_printers WHERE tenant_id=:tenant AND outlet_id=:outlet AND station_id=:station FOR UPDATE",
      { tenant: p.tenantId, outlet: p.outletId, station: stationId },
      ctx.tx,
    );
    const id = existing?.id ?? randomUUID(),
      version = existing ? Number(existing.version) : 0;
    if (existing) assertVersion(version, input.expectedVersion ?? 0);
    else if (input.expectedVersion !== undefined)
      throw new DomainError(
        "VERSION_CONFLICT",
        "Printer configuration changed",
      );
    const nextVersion = version + 1;
    await this.db.exec(
      `INSERT INTO station_printers(id,tenant_id,outlet_id,station_id,agent_device_id,printer_name,transport,enabled,version)
       VALUES (:id,:tenant,:outlet,:station,:device,:name,:transport,:enabled,:version)
       ON CONFLICT(tenant_id,outlet_id,station_id) DO UPDATE SET
         agent_device_id=EXCLUDED.agent_device_id,printer_name=EXCLUDED.printer_name,
         transport=EXCLUDED.transport,enabled=EXCLUDED.enabled,
         version=EXCLUDED.version,updated_at=now()`,
      {
        id,
        tenant: p.tenantId,
        outlet: p.outletId,
        station: stationId,
        device: input.agentDeviceId,
        name: input.printerName,
        transport: input.transport,
        enabled: input.enabled,
        version: nextVersion,
      },
      ctx.tx,
    );
    await this.commands.event(
      ctx,
      "printer.station_configured",
      id,
      nextVersion,
      {
        stationId,
        deviceId: input.agentDeviceId,
        transport: input.transport,
        enabled: input.enabled,
      },
    );
    return { id, stationId, version: nextVersion };
  }

  async enqueueAutomatic(ctx: CommandContext, ticketId: string) {
    const job = await this.createJob(ctx, ticketId, "automatic");
    if (!job) return;
    await this.commands.event(ctx, "printer.job_queued", job.id, 1, {
      ticketId,
      stationId: job.stationId,
      source: "automatic",
    });
  }

  async reprint(ctx: CommandContext, ticketId: string) {
    const job = await this.createJob(ctx, ticketId, "manual_reprint");
    if (!job)
      throw new DomainError(
        "PRINTER_NOT_CONFIGURED",
        "This station has no active printer",
        409,
      );
    await this.commands.event(ctx, "printer.job_queued", job.id, 1, {
      ticketId,
      stationId: job.stationId,
      source: "manual_reprint",
    });
    return { id: job.id, ticketId, stationId: job.stationId, status: "queued" };
  }

  async claim(p: Principal): Promise<PrintJob[]> {
    if (!p.deviceId || !p.permissions.includes("kitchen.read"))
      throw new DomainError(
        "DEVICE_REQUIRED",
        "An enrolled kitchen print agent is required",
        403,
      );
    const stations = p.stationIds ?? [];
    if (!stations.length) return [];
    return this.db.transaction(async (tx) => {
      await this.requireAuthority(p, tx);
      await this.assertPrintAgent(p, tx);
      await this.expireClaims(p, tx);
      const candidates = await this.db.rows<{ id: string }>(
        `SELECT j.id FROM kitchen_print_jobs j
         JOIN station_printers sp ON sp.id=j.printer_id
         WHERE j.tenant_id=:tenant AND j.outlet_id=:outlet
           AND sp.agent_device_id=:device AND sp.enabled
           AND j.station_id IN (:stations)
           AND j.status='queued'
         ORDER BY j.created_at,j.id
         LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,
        {
          tenant: p.tenantId,
          outlet: p.outletId,
          device: p.deviceId,
          stations,
        },
        tx,
      );
      if (!candidates.length) return [];
      const jobs = await this.db.rows(
        `UPDATE kitchen_print_jobs j
         SET status='claimed',claimed_by_device_id=:device,claim_until=now()+interval '60 seconds'
         FROM station_printers sp
         WHERE j.id IN (:ids) AND sp.id=j.printer_id AND sp.agent_device_id=:device AND sp.enabled
         RETURNING j.id,sp.printer_name AS "printerName",sp.transport,j.payload AS ticket`,
        { ids: candidates.map((job) => job.id), device: p.deviceId },
        tx,
      );
      return printJobSchema.array().parse(
        jobs.map((job) => ({
          id: job.id,
          printerName: job.printerName,
          transport: job.transport,
          ticket: {
            ...job.ticket,
            createdAt:
              job.ticket.createdAt instanceof Date
                ? job.ticket.createdAt.toISOString()
                : job.ticket.createdAt,
          },
        })),
      );
    });
  }

  async complete(
    p: Principal,
    id: string,
    input: CompletePrintJob,
    requestId: string,
  ) {
    if (
      !p.deviceId ||
      !p.permissions.includes("kitchen.read") ||
      !p.stationIds?.length
    )
      throw new DomainError(
        "DEVICE_REQUIRED",
        "An enrolled print agent is required",
        403,
      );
    return this.db.transaction(async (tx) => {
      await this.requireAuthority(p, tx);
      await this.assertPrintAgent(p, tx);
      const rows = await this.db.rows(
        `UPDATE kitchen_print_jobs j
         SET status=:status,printed_at=CASE WHEN :status='printed' THEN now() ELSE NULL END,
           failure_reason=:reason,claimed_by_device_id=NULL,claim_until=NULL
         WHERE j.id=:id AND j.tenant_id=:tenant AND j.outlet_id=:outlet
           AND j.claimed_by_device_id=:device AND j.status='claimed'
           AND j.station_id IN (:stations)
           AND EXISTS (SELECT 1 FROM station_printers sp
             WHERE sp.id=j.printer_id AND sp.agent_device_id=:device AND sp.enabled)
         RETURNING j.id`,
        {
          id,
          tenant: p.tenantId,
          outlet: p.outletId,
          device: p.deviceId,
          stations: p.stationIds,
          status: input.status,
          reason: input.failureReason ?? null,
        },
        tx,
      );
      if (!rows.length)
        throw new DomainError(
          "PRINT_JOB_UNAVAILABLE",
          "This print job is not assigned to this display or is no longer claimed",
          409,
        );
      await this.db.exec(
        "INSERT INTO audit_logs(id,tenant_id,outlet_id,actor_id,action,aggregate_id,request_id,payload) VALUES (:id,:tenant,:outlet,:actor,'printer.job_completed',:job,:request,CAST(:payload AS jsonb))",
        {
          id: randomUUID(),
          tenant: p.tenantId,
          outlet: p.outletId,
          actor: p.actorId,
          job: id,
          request: requestId,
          payload: JSON.stringify({ status: input.status }),
        },
        tx,
      );
      return { id, status: input.status };
    });
  }

  private async createJob(
    ctx: CommandContext,
    ticketId: string,
    source: "automatic" | "manual_reprint",
  ) {
    const p = ctx.principal,
      [ticket] = await this.db.rows(
        `SELECT k.id AS "ticketId",k.order_id AS "orderId",k.station_id AS "stationId",
           s.name AS "stationName",o.order_number AS "orderNumber",o.created_at AS "createdAt"
         FROM kitchen_tickets k
         JOIN stations s ON s.id=k.station_id AND s.tenant_id=k.tenant_id AND s.outlet_id=k.outlet_id
         JOIN orders o ON o.id=k.order_id AND o.tenant_id=k.tenant_id AND o.outlet_id=k.outlet_id
         WHERE k.id=:ticket AND k.tenant_id=:tenant AND k.outlet_id=:outlet`,
        { ticket: ticketId, tenant: p.tenantId, outlet: p.outletId },
        ctx.tx,
      );
    if (!ticket)
      throw new DomainError("NOT_FOUND", "Kitchen ticket unavailable", 404);
    const items = await this.db.rows(
      "SELECT i.name,i.quantity,i.notes FROM kitchen_ticket_items ki JOIN order_items i ON i.id=ki.order_item_id AND i.tenant_id=ki.tenant_id AND i.outlet_id=ki.outlet_id WHERE ki.ticket_id=:ticket AND ki.tenant_id=:tenant AND ki.outlet_id=:outlet ORDER BY i.id",
      { ticket: ticketId, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    const id = randomUUID(),
      payload = {
        ticketId: ticket.ticketId,
        orderId: ticket.orderId,
        orderNumber: ticket.orderNumber,
        stationId: ticket.stationId,
        stationName: ticket.stationName,
        createdAt:
          ticket.createdAt instanceof Date
            ? ticket.createdAt.toISOString()
            : ticket.createdAt,
        items,
      };
    const [printer] = await this.db.rows(
      "SELECT id FROM station_printers WHERE tenant_id=:tenant AND outlet_id=:outlet AND station_id=:station AND enabled",
      {
        tenant: p.tenantId,
        outlet: p.outletId,
        station: ticket.stationId,
      },
      ctx.tx,
    );
    if (!printer) return undefined;
    await this.db.exec(
      "INSERT INTO kitchen_print_jobs(id,tenant_id,outlet_id,printer_id,station_id,ticket_id,source,payload) VALUES (:id,:tenant,:outlet,:printer,:station,:ticket,:source,CAST(:payload AS jsonb))",
      {
        id,
        tenant: p.tenantId,
        outlet: p.outletId,
        printer: printer.id,
        station: ticket.stationId,
        ticket: ticketId,
        source,
        payload: JSON.stringify(payload),
      },
      ctx.tx,
    );
    return { id, stationId: ticket.stationId };
  }

  private async expireClaims(p: Principal, tx?: Tx) {
    await this.db.exec(
      `UPDATE kitchen_print_jobs
       SET status='uncertain',failure_reason='The print agent lease expired before the job was acknowledged; verify printer output before reprinting',
         claimed_by_device_id=NULL,claim_until=NULL
       WHERE tenant_id=:tenant AND outlet_id=:outlet AND status='claimed' AND claim_until<now()`,
      { tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
  }

  private async isAuthority(p: Principal, tx?: Tx) {
    const [authority] = await this.db.rows(
      "SELECT authority_node_id,mode FROM outlet_authorities WHERE tenant_id=:tenant AND outlet_id=:outlet FOR SHARE",
      { tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    return (
      authority?.authority_node_id === this.nodeId &&
      authority?.mode === `${this.role}_primary`
    );
  }

  private async requireAuthority(p: Principal, tx?: Tx) {
    if (!(await this.isAuthority(p, tx)))
      throw new DomainError(
        "OUTLET_AUTHORITY_CHANGED",
        "Contact the current outlet authority",
        409,
      );
  }

  private async assertPrintAgent(p: Principal, tx?: Tx) {
    const [device] = await this.db.rows(
      "SELECT id FROM devices WHERE id=:device AND tenant_id=:tenant AND outlet_id=:outlet AND revoked_at IS NULL AND print_agent_enabled",
      { device: p.deviceId, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    if (!device)
      throw new DomainError(
        "PRINT_AGENT_REQUIRED",
        "Register this desktop as a print agent first",
        403,
      );
  }
}

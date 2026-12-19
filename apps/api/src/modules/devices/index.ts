import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import { hashToken } from "@kdsfac/database/password";
import { assertVersion, DomainError } from "@kdsfac/domain";
import type { Principal } from "../identity/index.js";
import type {
  CommandContext,
  CommandService,
} from "../synchronization/index.js";
import type { StationService } from "../routing/index.js";
export class DeviceService {
  constructor(
    private db: Database,
    private commands: CommandService,
    private stations: StationService,
    private nodeId: string,
    private role: "edge" | "cloud",
  ) {}
  async enroll(
    ctx: CommandContext,
    input: { name: string; credential: string; stationIds: string[] },
  ) {
    const p = ctx.principal,
      id = randomUUID(),
      credential = input.credential;
    await this.stations.assertOwned(p, input.stationIds, ctx.tx);
    await this.db.exec(
      "INSERT INTO devices(id,tenant_id,outlet_id,name,credential_hash) VALUES (:id,:tenant,:outlet,:name,:hash)",
      {
        id,
        tenant: p.tenantId,
        outlet: p.outletId,
        name: input.name,
        hash: hashToken(credential),
      },
      ctx.tx,
    );
    for (const station of new Set(input.stationIds))
      await this.db.exec(
        "INSERT INTO device_station_assignments VALUES (:tenant,:outlet,:id,:station)",
        { tenant: p.tenantId, outlet: p.outletId, id, station },
        ctx.tx,
      );
    await this.commands.event(ctx, "device.enrolled", id, 1, {
      name: input.name,
      stationIds: input.stationIds,
    });
    // Only the credential hash is persisted; receipts never include credentials.
    return { id, version: 1, stationIds: input.stationIds };
  }
  async createActivation(
    ctx: CommandContext,
    input: {
      name: string;
      stationIds: string[];
      expiresAt: string;
      key: string;
      deviceId?: string;
      expectedVersion?: number;
    },
  ) {
    const p = ctx.principal;
    await this.stations.assertOwned(p, input.stationIds, ctx.tx);
    const [validity] = await this.db.rows(
      "SELECT CAST(:expiresAt AS timestamptz) > now() AS valid",
      { expiresAt: input.expiresAt },
      ctx.tx,
    );
    if (!validity?.valid)
      throw new DomainError(
        "INVALID_ACTIVATION_EXPIRY",
        "Activation expiry must be in the future",
        400,
      );
    const id = randomUUID();
    if (input.deviceId && input.expectedVersion) {
      const device = await this.active(
        ctx,
        input.deviceId,
        input.expectedVersion,
      );
      if (!device.print_agent_enabled && !device.activation_expires_at)
        throw new DomainError(
          "NOT_A_KDS_DESKTOP",
          "Only an activated KDS desktop can be renewed",
          400,
        );
      await this.db.exec(
        "UPDATE device_activations SET expires_at=now() WHERE device_id=:device AND expires_at>now()",
        { device: input.deviceId },
        ctx.tx,
      );
      await this.db.exec(
        "DELETE FROM device_station_assignments WHERE device_id=:device AND tenant_id=:tenant AND outlet_id=:outlet",
        { device: input.deviceId, tenant: p.tenantId, outlet: p.outletId },
        ctx.tx,
      );
      for (const station of new Set(input.stationIds))
        await this.db.exec(
          "INSERT INTO device_station_assignments VALUES (:tenant,:outlet,:device,:station)",
          {
            tenant: p.tenantId,
            outlet: p.outletId,
            device: input.deviceId,
            station,
          },
          ctx.tx,
        );
      await this.db.exec(
        "UPDATE station_printers SET enabled=false,version=version+1,updated_at=now() WHERE tenant_id=:tenant AND outlet_id=:outlet AND agent_device_id=:device AND station_id NOT IN (:stations) AND enabled",
        {
          tenant: p.tenantId,
          outlet: p.outletId,
          device: input.deviceId,
          stations: input.stationIds,
        },
        ctx.tx,
      );
      await this.db.exec(
        "UPDATE devices SET name=:name,credential_hash=:hash,activation_expires_at=:expiresAt,print_agent_enabled=true,version=version+1,updated_at=now() WHERE id=:device",
        {
          name: input.name,
          hash: hashToken(input.key),
          expiresAt: input.expiresAt,
          device: input.deviceId,
        },
        ctx.tx,
      );
      await this.commands.event(
        ctx,
        "device.activation_renewed",
        input.deviceId,
        input.expectedVersion + 1,
        { stationIds: input.stationIds, expiresAt: input.expiresAt },
      );
    }
    await this.db.exec(
      "INSERT INTO device_activations(id,tenant_id,outlet_id,name,activation_key_hash,expires_at,created_by,device_id) VALUES (:id,:tenant,:outlet,:name,:hash,:expiresAt,:actor,:device)",
      {
        id,
        tenant: p.tenantId,
        outlet: p.outletId,
        name: input.name,
        hash: hashToken(input.key),
        expiresAt: input.expiresAt,
        actor: p.actorId,
        device: input.deviceId ?? null,
      },
      ctx.tx,
    );
    for (const station of new Set(input.stationIds))
      await this.db.exec(
        "INSERT INTO device_activation_stations VALUES (:tenant,:outlet,:activation,:station)",
        {
          tenant: p.tenantId,
          outlet: p.outletId,
          activation: id,
          station,
        },
        ctx.tx,
      );
    await this.commands.event(ctx, "device.activation_key_created", id, 1, {
      name: input.name,
      stationIds: input.stationIds,
      expiresAt: input.expiresAt,
      deviceId: input.deviceId ?? null,
    });
    return {
      id,
      expiresAt: input.expiresAt,
      deviceId: input.deviceId ?? null,
    };
  }
  async activate(key: string, requestId: string) {
    const keyHash = hashToken(key);
    return this.db.transaction(async (tx) => {
      const [activation] = await this.db.rows(
        `SELECT id,tenant_id,outlet_id,name,expires_at,created_by,device_id,
           expires_at>now() AS valid
         FROM device_activations WHERE activation_key_hash=:hash FOR UPDATE`,
        { hash: keyHash },
        tx,
      );
      if (!activation)
        throw new DomainError(
          "INVALID_ACTIVATION_KEY",
          "Activation key is invalid",
          403,
        );
      if (!activation.valid)
        throw new DomainError(
          "ACTIVATION_EXPIRED",
          "This activation key has expired",
          403,
        );
      await this.requireAuthority(
        activation.tenant_id,
        activation.outlet_id,
        tx,
      );
      if (activation.device_id) {
        const [device] = await this.db.rows(
          `SELECT id,activation_expires_at>now() AS valid FROM devices
           WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet
             AND credential_hash=:hash AND revoked_at IS NULL`,
          {
            id: activation.device_id,
            tenant: activation.tenant_id,
            outlet: activation.outlet_id,
            hash: keyHash,
          },
          tx,
        );
        if (!device)
          throw new DomainError(
            "ACTIVATION_REVOKED",
            "This activation has been revoked",
            403,
          );
        if (!device.valid)
          throw new DomainError(
            "ACTIVATION_EXPIRED",
            "This activation has expired",
            403,
          );
        return {
          tenantId: activation.tenant_id,
          outletId: activation.outlet_id,
          deviceId: activation.device_id,
          displayName: activation.name,
          expiresAt: new Date(activation.expires_at).toISOString(),
        };
      }
      const deviceId = randomUUID();
      await this.db.exec(
        `INSERT INTO devices(id,tenant_id,outlet_id,name,credential_hash,activation_expires_at,print_agent_enabled)
         VALUES (:id,:tenant,:outlet,:name,:hash,:expiresAt,true)`,
        {
          id: deviceId,
          tenant: activation.tenant_id,
          outlet: activation.outlet_id,
          name: activation.name,
          hash: keyHash,
          expiresAt: activation.expires_at,
        },
        tx,
      );
      const stations = await this.db.rows(
        "SELECT station_id FROM device_activation_stations WHERE activation_id=:id",
        { id: activation.id },
        tx,
      );
      for (const station of stations)
        await this.db.exec(
          "INSERT INTO device_station_assignments VALUES (:tenant,:outlet,:device,:station)",
          {
            tenant: activation.tenant_id,
            outlet: activation.outlet_id,
            device: deviceId,
            station: station.station_id,
          },
          tx,
        );
      await this.db.exec(
        "UPDATE device_activations SET device_id=:device WHERE id=:id",
        { device: deviceId, id: activation.id },
        tx,
      );
      await this.db.exec(
        `INSERT INTO audit_logs(id,tenant_id,outlet_id,actor_id,action,aggregate_id,request_id,payload)
         VALUES (:id,:tenant,:outlet,:actor,'device.activated',:device,:request,CAST(:payload AS jsonb))`,
        {
          id: randomUUID(),
          tenant: activation.tenant_id,
          outlet: activation.outlet_id,
          actor: activation.created_by,
          device: deviceId,
          request: requestId,
          payload: JSON.stringify({ activationId: activation.id }),
        },
        tx,
      );
      return {
        tenantId: activation.tenant_id,
        outletId: activation.outlet_id,
        deviceId,
        displayName: activation.name,
        expiresAt: new Date(activation.expires_at).toISOString(),
      };
    });
  }
  private async requireAuthority(tenantId: string, outletId: string, tx: Tx) {
    const [authority] = await this.db.rows(
      "SELECT authority_node_id,mode FROM outlet_authorities WHERE tenant_id=:tenant AND outlet_id=:outlet FOR SHARE",
      { tenant: tenantId, outlet: outletId },
      tx,
    );
    if (
      authority?.authority_node_id !== this.nodeId ||
      authority?.mode !== `${this.role}_primary`
    )
      throw new DomainError(
        "OUTLET_AUTHORITY_CHANGED",
        "Contact the current outlet authority to activate this desktop",
        409,
      );
  }
  async registerPrintAgent(ctx: CommandContext) {
    const p = ctx.principal;
    if (
      !p.deviceId ||
      !p.permissions.includes("kitchen.read") ||
      !p.stationIds?.length
    )
      throw new DomainError(
        "NOT_AUTHORIZED",
        "An enrolled kitchen display assigned to a station is required",
        403,
      );
    const [updated] = await this.db.rows(
      "UPDATE devices SET print_agent_enabled=true,version=version+1,updated_at=now() WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet AND revoked_at IS NULL AND print_agent_enabled=false RETURNING version",
      { id: p.deviceId, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (updated) {
      const version = Number(updated.version);
      await this.commands.event(
        ctx,
        "device.print_agent_registered",
        p.deviceId,
        version,
        { stationIds: p.stationIds },
      );
      return { registered: true, version };
    }
    const [existing] = await this.db.rows(
      "SELECT version FROM devices WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet AND revoked_at IS NULL AND print_agent_enabled=true",
      { id: p.deviceId, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!existing)
      throw new DomainError("DEVICE_REVOKED", "Device unavailable", 403);
    return { registered: true, version: Number(existing.version) };
  }
  async pairing(
    ctx: CommandContext,
    input: { id: string; name: string; code: string; stationIds: string[] },
  ) {
    const p = ctx.principal;
    await this.stations.assertOwned(p, input.stationIds, ctx.tx);
    const [row] = await this.db.rows(
      `INSERT INTO device_pairings(id,tenant_id,outlet_id,name,code_hash,expires_at) VALUES (:id,:tenant,:outlet,:name,:hash,now()+interval '5 minutes') RETURNING expires_at`,
      {
        id: input.id,
        tenant: p.tenantId,
        outlet: p.outletId,
        name: input.name,
        hash: hashToken(input.code),
      },
      ctx.tx,
    );
    for (const station of input.stationIds)
      await this.db.exec(
        "INSERT INTO device_pairing_stations VALUES (:tenant,:outlet,:id,:station)",
        { tenant: p.tenantId, outlet: p.outletId, id: input.id, station },
        ctx.tx,
      );
    await this.commands.event(ctx, "device.pairing_created", input.id, 1, {
      name: input.name,
      stationIds: input.stationIds,
      expiresAt: row!.expires_at,
    });
    return { id: input.id, name: input.name, expiresAt: row!.expires_at };
  }
  async claim(
    ctx: CommandContext,
    input: { code: string; credential: string },
  ) {
    const p = ctx.principal;
    if (
      !p.permissions.includes("kitchen.read") &&
      !p.permissions.includes("orders.write")
    )
      throw new DomainError(
        "NOT_AUTHORIZED",
        "Display access is required",
        403,
      );
    const [pairing] = await this.db.rows(
      "SELECT id,name FROM device_pairings WHERE code_hash=:hash AND tenant_id=:tenant AND outlet_id=:outlet AND consumed_at IS NULL AND expires_at>now() FOR UPDATE",
      { hash: hashToken(input.code), tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!pairing)
      throw new DomainError(
        "PAIRING_UNAVAILABLE",
        "Pairing code is invalid, expired or already used",
        403,
      );
    const stations = await this.db.rows(
      "SELECT station_id FROM device_pairing_stations WHERE pairing_id=:id",
      { id: pairing.id },
      ctx.tx,
    );
    const device = await this.enroll(ctx, {
      name: pairing.name,
      credential: input.credential,
      stationIds: stations.map((row) => row.station_id as string),
    });
    await this.db.exec(
      "UPDATE device_pairings SET consumed_at=now(),device_id=:device WHERE id=:id",
      { id: pairing.id, device: device.id },
      ctx.tx,
    );
    await this.commands.event(ctx, "device.paired", device.id, 1, {
      pairingId: pairing.id,
      stationIds: device.stationIds,
    });
    return device;
  }
  private async active(
    ctx: CommandContext,
    id: string,
    expectedVersion: number,
  ) {
    const p = ctx.principal;
    const [device] = await this.db.rows(
      "SELECT id,version,revoked_at,print_agent_enabled,activation_expires_at FROM devices WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet FOR UPDATE",
      { id, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    if (!device) throw new DomainError("NOT_FOUND", "Device unavailable", 404);
    assertVersion(Number(device.version), expectedVersion);
    if (device.revoked_at)
      throw new DomainError("DEVICE_REVOKED", "Device is already revoked", 409);
    return device;
  }
  async assign(
    ctx: CommandContext,
    id: string,
    input: { expectedVersion: number; stationIds: string[] },
  ) {
    await this.active(ctx, id, input.expectedVersion);
    const p = ctx.principal;
    await this.stations.assertOwned(p, input.stationIds, ctx.tx);
    await this.db.exec(
      "DELETE FROM device_station_assignments WHERE device_id=:id AND tenant_id=:tenant AND outlet_id=:outlet",
      { id, tenant: p.tenantId, outlet: p.outletId },
      ctx.tx,
    );
    for (const station of input.stationIds)
      await this.db.exec(
        "INSERT INTO device_station_assignments VALUES (:tenant,:outlet,:id,:station)",
        { id, tenant: p.tenantId, outlet: p.outletId, station },
        ctx.tx,
      );
    await this.db.exec(
      "UPDATE station_printers SET enabled=false,version=version+1,updated_at=now() WHERE tenant_id=:tenant AND outlet_id=:outlet AND agent_device_id=:id AND station_id NOT IN (:stations) AND enabled",
      {
        id,
        tenant: p.tenantId,
        outlet: p.outletId,
        stations: input.stationIds,
      },
      ctx.tx,
    );
    await this.db.exec(
      "UPDATE devices SET version=version+1,updated_at=now() WHERE id=:id",
      { id },
      ctx.tx,
    );
    await this.commands.event(
      ctx,
      "device.assignments_updated",
      id,
      input.expectedVersion + 1,
      { stationIds: input.stationIds },
    );
    return {
      id,
      version: input.expectedVersion + 1,
      stationIds: input.stationIds,
    };
  }
  async revoke(
    ctx: CommandContext,
    id: string,
    input: { expectedVersion: number; reason: string },
  ) {
    await this.active(ctx, id, input.expectedVersion);
    await this.db.exec(
      "UPDATE devices SET revoked_at=now(),version=version+1,updated_at=now() WHERE id=:id",
      { id },
      ctx.tx,
    );
    await this.db.exec(
      "UPDATE station_printers SET enabled=false,version=version+1,updated_at=now() WHERE tenant_id=:tenant AND outlet_id=:outlet AND agent_device_id=:id AND enabled",
      {
        id,
        tenant: ctx.principal.tenantId,
        outlet: ctx.principal.outletId,
      },
      ctx.tx,
    );
    await this.commands.event(
      ctx,
      "device.revoked",
      id,
      input.expectedVersion + 1,
      { reason: input.reason },
    );
    return { id, version: input.expectedVersion + 1, revoked: true };
  }
  async list(p: Principal) {
    return this.db.rows(
      `SELECT d.id,d.name,d.version,d.revoked_at AS "revokedAt",
         d.activation_expires_at AS "activationExpiresAt",
         d.print_agent_enabled AS "printAgent",
         COALESCE((SELECT json_agg(a.station_id ORDER BY a.station_id) FROM device_station_assignments a WHERE a.device_id=d.id),'[]'::json) AS "stationIds"
       FROM devices d WHERE d.tenant_id=:tenant AND d.outlet_id=:outlet
       ORDER BY d.created_at,d.id LIMIT 100`,
      { tenant: p.tenantId, outlet: p.outletId },
    );
  }
}

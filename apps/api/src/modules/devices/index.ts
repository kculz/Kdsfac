import { randomUUID } from "node:crypto";
import type { Database } from "@kdsfac/database";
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
      "SELECT id,version,revoked_at FROM devices WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet FOR UPDATE",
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
      `SELECT d.id,d.name,d.version,d.revoked_at AS "revokedAt",COALESCE((SELECT json_agg(a.station_id ORDER BY a.station_id) FROM device_station_assignments a WHERE a.device_id=d.id),'[]'::json) AS "stationIds" FROM devices d WHERE d.tenant_id=:tenant AND d.outlet_id=:outlet ORDER BY d.created_at,d.id LIMIT 100`,
      { tenant: p.tenantId, outlet: p.outletId },
    );
  }
}

import { randomUUID } from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import {
  hashToken,
  token,
  verifyPassword,
  hashPassword,
} from "@kdsfac/database/password";
import { DomainError } from "@kdsfac/domain";
const dummyPasswordHash = hashPassword("invalid-account");
export interface Principal {
  tenantId: string;
  outletId: string;
  actorId: string;
  permissions: string[];
  deviceId?: string;
  stationIds?: string[];
}
export class IdentityService {
  constructor(private db: Database) {}
  private async issue(
    tenantId: string,
    outletId: string,
    userId: string,
    tx?: Tx,
  ) {
    const accessToken = token(),
      refreshToken = token();
    await this.db.exec(
      `INSERT INTO refresh_sessions(id,tenant_id,outlet_id,user_id,access_hash,refresh_hash,access_expires_at,refresh_expires_at) VALUES (:id,:tenantId,:outletId,:userId,:access,:refresh,now()+interval '15 minutes',now()+interval '7 days')`,
      {
        id: randomUUID(),
        tenantId,
        outletId,
        userId,
        access: hashToken(accessToken),
        refresh: hashToken(refreshToken),
      },
      tx,
    );
    return { accessToken, refreshToken, expiresIn: 900 };
  }
  async login(input: {
    tenantId: string;
    outletId: string;
    email: string;
    password: string;
  }) {
    const [user] = await this.db.rows(
      `SELECT u.* FROM users u WHERE u.tenant_id=:tenantId AND u.email=:email AND EXISTS(SELECT 1 FROM user_outlet_roles r WHERE r.user_id=u.id AND r.tenant_id=u.tenant_id AND r.outlet_id=:outletId)`,
      input,
    );
    // Equalize password work for unknown accounts.
    const valid = verifyPassword(
      input.password,
      user?.password_hash ?? dummyPasswordHash,
    );
    if (!user || !valid)
      throw new DomainError("INVALID_CREDENTIALS", "Invalid credentials", 401);
    return this.issue(input.tenantId, input.outletId, user.id);
  }
  async refresh(refreshToken: string) {
    return this.db.transaction(async (tx) => {
      const [session] = await this.db.rows(
        `SELECT * FROM refresh_sessions WHERE refresh_hash=:hash AND revoked_at IS NULL AND refresh_expires_at>now() FOR UPDATE`,
        { hash: hashToken(refreshToken) },
        tx,
      );
      if (!session)
        throw new DomainError(
          "INVALID_SESSION",
          "Session expired or revoked",
          401,
        );
      await this.db.exec(
        "UPDATE refresh_sessions SET revoked_at=now() WHERE id=:id",
        { id: session.id },
        tx,
      );
      return this.issue(
        session.tenant_id,
        session.outlet_id,
        session.user_id,
        tx,
      );
    });
  }
  async switchOutlet(p: Principal, outletId: string, access: string) {
    return this.db.transaction(async (tx) => {
      const [session] = await this.db.rows(
        "SELECT id FROM refresh_sessions WHERE access_hash=:hash AND revoked_at IS NULL AND access_expires_at>now() FOR UPDATE",
        { hash: hashToken(access) },
        tx,
      );
      if (!session)
        throw new DomainError(
          "INVALID_SESSION",
          "Session expired or revoked",
          401,
        );
      const [membership] = await this.db.rows(
        "SELECT user_id FROM user_outlet_roles WHERE tenant_id=:tenant AND outlet_id=:outlet AND user_id=:user LIMIT 1",
        { tenant: p.tenantId, outlet: outletId, user: p.actorId },
        tx,
      );
      if (!membership)
        throw new DomainError("NOT_AUTHORIZED", "Outlet unavailable", 403);
      await this.db.exec(
        "UPDATE refresh_sessions SET revoked_at=now() WHERE id=:id",
        { id: session.id },
        tx,
      );
      return this.issue(p.tenantId, outletId, p.actorId, tx);
    });
  }
  async logout(access: string) {
    await this.db.exec(
      "UPDATE refresh_sessions SET revoked_at=now() WHERE access_hash=:hash",
      { hash: hashToken(access) },
    );
  }
  async refreshDeviceScope(p: Principal, tx?: Tx): Promise<Principal> {
    if (!p.deviceId) return p;
    const [device] = await this.db.rows(
      "SELECT id FROM devices WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet AND revoked_at IS NULL",
      { id: p.deviceId, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    if (!device)
      throw new DomainError("DEVICE_REVOKED", "Device unavailable", 403);
    const assignments = await this.db.rows(
      "SELECT station_id FROM device_station_assignments WHERE device_id=:id AND tenant_id=:tenant AND outlet_id=:outlet",
      { id: p.deviceId, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    return {
      ...p,
      stationIds: assignments.map((row) => row.station_id as string),
    };
  }
  async authenticate(access: string, deviceToken?: string): Promise<Principal> {
    const [s] = await this.db.rows(
      `SELECT * FROM refresh_sessions WHERE access_hash=:hash AND revoked_at IS NULL AND access_expires_at>now()`,
      { hash: hashToken(access) },
    );
    if (!s)
      throw new DomainError("NOT_AUTHORIZED", "Authentication required", 401);
    const permissions = (
      await this.db.rows(
        `SELECT DISTINCT p.permission FROM user_outlet_roles r JOIN role_permissions p ON p.role_id=r.role_id AND p.tenant_id=r.tenant_id WHERE r.tenant_id=:tenant AND r.outlet_id=:outlet AND r.user_id=:user`,
        { tenant: s.tenant_id, outlet: s.outlet_id, user: s.user_id },
      )
    ).map((p) => p.permission as string);
    const principal: Principal = {
      tenantId: s.tenant_id,
      outletId: s.outlet_id,
      actorId: s.user_id,
      permissions,
    };
    if (deviceToken) {
      const [d] = await this.db.rows(
        "SELECT id FROM devices WHERE tenant_id=:tenant AND outlet_id=:outlet AND credential_hash=:hash AND revoked_at IS NULL",
        {
          tenant: s.tenant_id,
          outlet: s.outlet_id,
          hash: hashToken(deviceToken),
        },
      );
      if (!d)
        throw new DomainError("DEVICE_REVOKED", "Device unavailable", 403);
      principal.deviceId = d.id;
      return this.refreshDeviceScope(principal);
    }
    return principal;
  }
}
export function permit(p: Principal, permission: string) {
  if (!p.permissions.includes(permission))
    throw new DomainError("NOT_AUTHORIZED", "Permission required", 403);
}

export { StaffService } from "./staff.js";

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
  activationExpiresAt?: string | null;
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
      `SELECT u.* FROM users u JOIN tenants t ON t.id=u.tenant_id AND t.status='active' WHERE u.tenant_id=:tenantId AND u.email=:email AND u.disabled_at IS NULL AND EXISTS(SELECT 1 FROM user_outlet_roles r WHERE r.user_id=u.id AND r.tenant_id=u.tenant_id AND r.outlet_id=:outletId)`,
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
  async loginByEmail(input: { email: string; password: string }) {
    const email = input.email.trim().toLowerCase(),
      accounts = await this.db.rows<{
        id: string;
        tenant_id: string;
        password_hash: string;
      }>("SELECT id,tenant_id,password_hash FROM users WHERE lower(email)=:email AND disabled_at IS NULL", {
        email,
      });
    if (!accounts.length) verifyPassword(input.password, dummyPasswordHash);
    const validUserIds = new Set(
      accounts
        .filter((account) => verifyPassword(input.password, account.password_hash))
        .map((account) => account.id),
    );
    if (!validUserIds.size)
      throw new DomainError("INVALID_CREDENTIALS", "Invalid credentials", 401);

    const memberships = await this.db.rows<{
      userId: string;
      tenantId: string;
      tenantName: string;
      outletId: string;
      outletName: string;
    }>(
      `SELECT DISTINCT r.user_id AS "userId",r.tenant_id AS "tenantId",
         t.name AS "tenantName",r.outlet_id AS "outletId",o.name AS "outletName"
       FROM user_outlet_roles r
       JOIN users u ON u.id=r.user_id AND u.tenant_id=r.tenant_id
       JOIN tenants t ON t.id=r.tenant_id AND t.status='active'
       JOIN outlets o ON o.id=r.outlet_id AND o.tenant_id=r.tenant_id
       WHERE lower(u.email)=:email
       ORDER BY t.name,o.name,r.tenant_id,r.outlet_id`,
      { email },
    );
    const available = memberships.filter((membership) =>
      validUserIds.has(membership.userId),
    );
    if (!available.length)
      throw new DomainError("INVALID_CREDENTIALS", "Invalid credentials", 401);
    if (available.length === 1) {
      const membership = available[0]!;
      return this.issue(
        membership.tenantId,
        membership.outletId,
        membership.userId,
      );
    }

    return this.db.transaction(async (tx) => {
      await this.db.exec(
        "DELETE FROM auth_login_challenges WHERE expires_at<=now() OR consumed_at<now()-interval '1 day'",
        {},
        tx,
      );
      const challenges = new Map<string, string>();
      for (const membership of available) {
        if (challenges.has(membership.userId)) continue;
        const challengeToken = token();
        challenges.set(membership.userId, challengeToken);
        await this.db.exec(
          "INSERT INTO auth_login_challenges(id,user_id,token_hash,expires_at) VALUES (:id,:user,:hash,now()+interval '5 minutes')",
          {
            id: randomUUID(),
            user: membership.userId,
            hash: hashToken(challengeToken),
          },
          tx,
        );
      }
      return {
        selectionRequired: true as const,
        workspaces: available.map((membership) => ({
          tenantId: membership.tenantId,
          tenantName: membership.tenantName,
          outletId: membership.outletId,
          outletName: membership.outletName,
          challengeToken: challenges.get(membership.userId)!,
        })),
      };
    });
  }
  async selectWorkspace(input: {
    challengeToken: string;
    tenantId: string;
    outletId: string;
  }) {
    return this.db.transaction(async (tx) => {
      const [challenge] = await this.db.rows<{ id: string; user_id: string }>(
        `SELECT id,user_id FROM auth_login_challenges
         WHERE token_hash=:hash AND consumed_at IS NULL AND expires_at>now()
         FOR UPDATE`,
        { hash: hashToken(input.challengeToken) },
        tx,
      );
      if (!challenge)
        throw new DomainError("INVALID_CREDENTIALS", "Invalid credentials", 401);
      const [membership] = await this.db.rows(
        `SELECT r.user_id FROM user_outlet_roles r
         JOIN tenants t ON t.id=r.tenant_id AND t.status='active'
         WHERE r.user_id=:user AND r.tenant_id=:tenant AND r.outlet_id=:outlet
         LIMIT 1`,
        {
          user: challenge.user_id,
          tenant: input.tenantId,
          outlet: input.outletId,
        },
        tx,
      );
      if (!membership)
        throw new DomainError("INVALID_CREDENTIALS", "Invalid credentials", 401);
      const consumed = await this.db.rows(
        `UPDATE auth_login_challenges SET consumed_at=now()
         WHERE id=:id AND consumed_at IS NULL AND expires_at>now()
         RETURNING id`,
        { id: challenge.id },
        tx,
      );
      if (!consumed.length)
        throw new DomainError("INVALID_CREDENTIALS", "Invalid credentials", 401);
      return this.issue(
        input.tenantId,
        input.outletId,
        challenge.user_id,
        tx,
      );
    });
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
      `SELECT id,activation_expires_at,
         activation_expires_at IS NULL OR activation_expires_at>now() AS activation_valid
       FROM devices WHERE id=:id AND tenant_id=:tenant AND outlet_id=:outlet
         AND revoked_at IS NULL`,
      { id: p.deviceId, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    if (!device)
      throw new DomainError("DEVICE_REVOKED", "Device unavailable", 403);
    if (!device.activation_valid)
      throw new DomainError(
        "ACTIVATION_EXPIRED",
        "This KDS desktop activation has expired",
        403,
      );
    const assignments = await this.db.rows(
      "SELECT station_id FROM device_station_assignments WHERE device_id=:id AND tenant_id=:tenant AND outlet_id=:outlet",
      { id: p.deviceId, tenant: p.tenantId, outlet: p.outletId },
      tx,
    );
    return {
      ...p,
      stationIds: assignments.map((row) => row.station_id as string),
      activationExpiresAt: device.activation_expires_at
        ? new Date(device.activation_expires_at).toISOString()
        : null,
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

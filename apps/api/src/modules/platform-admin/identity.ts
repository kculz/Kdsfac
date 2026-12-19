import {
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Database, Tx } from "@kdsfac/database";
import {
  hashPassword,
  hashToken,
  token,
  verifyPassword,
} from "@kdsfac/database/password";
import { DomainError } from "@kdsfac/domain";
import {
  computeTenantEntitlements,
  PLAN_PRICING,
  type BillingCycle,
  type PlatformPricing,
  type PlanTier,
} from "@kdsfac/contracts";
import { log } from "@kdsfac/observability";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  newTotpSecret,
  verifyTotp,
} from "./totp.js";
import type { EmailSender } from "../notifications/email.js";

const invalidPasswordHash = hashPassword("invalid-platform-account");
const ownerPermissions = [
  "orders.write",
  "orders.read",
  "kitchen.read",
  "kitchen.bump",
  "kitchen.start",
  "kitchen.recall",
  "devices.manage",
  "catalog.manage",
  "routing.manage",
  "staff.manage",
  "orders.amend",
  "orders.cancel",
  "outlets.create",
  "printing.manage",
];

export interface PlatformAdminPrincipal {
  id: string;
  email: string;
}

export class PlatformAdminIdentityService {
  constructor(
    private db: Database,
    private encryptionKey?: string,
    private nodeId = "cloud-local",
    private role: "edge" | "cloud" = "cloud",
    private emailSender?: EmailSender,
    private environment: "development" | "test" | "production" = "development",
  ) {}

  async bootstrap(emailInput: string, password: string, tx?: Tx) {
    this.assertCloud();
    if (password.length < 8 || password.length > 256)
      throw new Error(
        "Platform administrator passwords must be 8-256 characters",
      );
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.trim()))
      throw new Error("A valid platform administrator email is required");
    const key = this.requireEncryptionKey(),
      email = emailInput.trim().toLowerCase(),
      secret = newTotpSecret(),
      id = randomUUID();
    await this.db.exec(
      "INSERT INTO platform_admins(id,email,password_hash,totp_secret_ciphertext) VALUES (:id,:email,:password,:secret)",
      {
        id,
        email,
        password: hashPassword(password),
        secret: encryptTotpSecret(secret, key),
      },
      tx,
    );
    return {
      id,
      email,
      totpSecret: secret,
      otpauthUrl: `otpauth://totp/KDSFAC:${encodeURIComponent(email)}?secret=${secret}&issuer=KDSFAC&algorithm=SHA1&digits=6&period=30`,
    };
  }

  async upsertSeedAdmin(emailInput: string, password: string, tx?: Tx) {
    this.assertCloud();
    if (password.length < 8 || password.length > 256)
      throw new Error(
        "Platform administrator passwords must be 8-256 characters",
      );
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.trim()))
      throw new Error("A valid platform administrator email is required");
    this.requireEncryptionKey();
    const email = emailInput.trim().toLowerCase();
    const [existing] = await this.db.rows<{ id: string; email: string }>(
      "SELECT id, email FROM platform_admins WHERE lower(email)=:email",
      { email },
      tx,
    );
    if (existing) {
      await this.db.exec(
        "UPDATE platform_admins SET password_hash=:password, disabled_at=NULL WHERE id=:id",
        { id: existing.id, password: hashPassword(password) },
        tx,
      );
      return {
        id: existing.id,
        email: existing.email,
        status: "updated" as const,
      };
    }
    const created = await this.bootstrap(email, password, tx);
    return {
      id: created.id,
      email: created.email,
      status: "created" as const,
      otpauthUrl: created.otpauthUrl,
    };
  }

  async beginLogin(
    input: { email: string; password: string },
    requestId: string,
  ) {
    this.assertCloud();
    this.requireEncryptionKey();
    const email = input.email.trim().toLowerCase(),
      [admin] = await this.db.rows(
        "SELECT id,email,password_hash FROM platform_admins WHERE email=:email AND disabled_at IS NULL",
        { email },
      );
    const validPassword = verifyPassword(
      input.password,
      admin?.password_hash ?? invalidPasswordHash,
    );
    if (!admin || !validPassword)
      throw new DomainError("INVALID_CREDENTIALS", "Invalid credentials", 401);

    const challengeToken = token();
    await this.db.transaction(async (tx) => {
      await this.db.exec(
        "DELETE FROM platform_admin_auth_challenges WHERE expires_at<now() OR consumed_at<now()-interval '1 day'",
        {},
        tx,
      );
      await this.db.exec(
        "INSERT INTO platform_admin_auth_challenges(id,admin_id,challenge_hash,expires_at) VALUES (:id,:admin,:hash,now()+interval '10 minutes')",
        {
          id: randomUUID(),
          admin: admin.id,
          hash: hashToken(challengeToken),
        },
        tx,
      );
      await this.audit(
        admin.id,
        "admin.login_challenge_started",
        requestId,
        {},
        tx,
      );
    });
    return {
      challengeToken,
      admin: { email: admin.email },
      expiresIn: 600,
    };
  }

  async sendEmailOtp(challengeToken: string, requestId: string) {
    this.assertCloud();
    this.requireEncryptionKey();
    if (!this.emailSender)
      throw new DomainError(
        "EMAIL_UNAVAILABLE",
        "Email delivery is not configured",
        503,
      );

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0"),
      codeHash = this.hashEmailOtp(code),
      challengeHash = hashToken(challengeToken);
    const result = await this.db.transaction(async (tx) => {
      const [challenge] = await this.db.rows(
        "SELECT c.id,c.admin_id,a.email,c.email_otp_sent_at,c.email_otp_sends FROM platform_admin_auth_challenges c JOIN platform_admins a ON a.id=c.admin_id WHERE c.challenge_hash=:hash AND c.consumed_at IS NULL AND c.expires_at>now() AND c.attempts<5 AND a.disabled_at IS NULL FOR UPDATE OF c",
        { hash: challengeHash },
        tx,
      );
      if (!challenge) return { error: "invalid" as const };
      if (Number(challenge.email_otp_sends) >= 3)
        return { error: "limit" as const };
      if (
        challenge.email_otp_sent_at &&
        new Date(challenge.email_otp_sent_at).getTime() > Date.now() - 60_000
      )
        return { error: "cooldown" as const };

      await this.db.exec(
        "UPDATE platform_admin_auth_challenges SET email_otp_hash=:codeHash,email_otp_expires_at=now()+interval '5 minutes',email_otp_sent_at=now(),email_otp_sends=email_otp_sends+1 WHERE id=:id",
        { id: challenge.id, codeHash },
        tx,
      );
      await this.audit(
        challenge.admin_id,
        "admin.email_otp_requested",
        requestId,
        {},
        tx,
      );
      return {
        challengeId: challenge.id,
        email: challenge.email as string,
      };
    });

    if ("error" in result) {
      if (result.error === "limit")
        throw new DomainError(
          "OTP_RATE_LIMITED",
          "The email code limit has been reached. Sign in again to request a new code.",
          429,
        );
      if (result.error === "cooldown")
        throw new DomainError(
          "OTP_RATE_LIMITED",
          "Wait one minute before requesting another email code.",
          429,
        );
      throw new DomainError(
        "INVALID_CREDENTIALS",
        "The sign-in challenge is invalid or expired",
        401,
      );
    }

    try {
      await this.emailSender.send({
        to: result.email,
        subject: "Your KDSFAC Super Admin sign-in code",
        text: `Your KDSFAC Super Admin verification code is ${code}. It expires in five minutes. If you did not request this code, you can ignore this email.`,
      });
    } catch (error) {
      await this.db.exec(
        "UPDATE platform_admin_auth_challenges SET email_otp_hash=NULL,email_otp_expires_at=NULL,email_otp_sent_at=NULL,email_otp_sends=email_otp_sends-1 WHERE id=:id AND email_otp_hash=:codeHash",
        { id: result.challengeId, codeHash },
      );
      log("error", "Platform email OTP delivery failed", {
        error: String(error),
      });
      throw new DomainError(
        "EMAIL_DELIVERY_FAILED",
        "We could not deliver the verification email. Try again shortly.",
        503,
      );
    }
    if (this.environment === "development")
      console.info(`[KDSFAC development OTP] ${result.email}: ${code}`);
    return { sent: true, expiresIn: 300 };
  }

  async verifyLogin(
    input: {
      challengeToken: string;
      method: "authenticator" | "email";
      code: string;
    },
    requestId: string,
  ) {
    this.assertCloud();
    const encryptionKey = this.requireEncryptionKey();
    const result = await this.db.transaction(async (tx) => {
      const [challenge] = await this.db.rows(
        "SELECT c.id,c.admin_id,c.attempts,c.email_otp_hash,(c.email_otp_expires_at>now()) AS email_otp_valid,a.email,a.totp_secret_ciphertext,a.last_totp_step FROM platform_admin_auth_challenges c JOIN platform_admins a ON a.id=c.admin_id WHERE c.challenge_hash=:hash AND c.consumed_at IS NULL AND c.expires_at>now() AND c.attempts<5 AND a.disabled_at IS NULL FOR UPDATE OF c",
        { hash: hashToken(input.challengeToken) },
        tx,
      );
      if (!challenge) return { error: true as const };

      let accepted = false;
      if (input.method === "authenticator") {
        const secret = decryptTotpSecret(
          challenge.totp_secret_ciphertext,
          encryptionKey,
        );
        const step = verifyTotp(secret, input.code);
        if (step !== undefined && step > Number(challenge.last_totp_step)) {
          const updated = await this.db.rows(
            "UPDATE platform_admins SET last_totp_step=:step WHERE id=:id AND disabled_at IS NULL AND last_totp_step<:step RETURNING id",
            { id: challenge.admin_id, step },
            tx,
          );
          accepted = updated.length > 0;
        }
      } else if (
        input.method === "email" &&
        challenge.email_otp_hash &&
        challenge.email_otp_valid
      ) {
        accepted = this.matchesEmailOtp(input.code, challenge.email_otp_hash);
      }

      if (!accepted) {
        await this.db.exec(
          "UPDATE platform_admin_auth_challenges SET attempts=attempts+1,consumed_at=CASE WHEN attempts+1>=5 THEN now() ELSE consumed_at END,email_otp_hash=CASE WHEN attempts+1>=5 THEN NULL ELSE email_otp_hash END WHERE id=:id",
          { id: challenge.id },
          tx,
        );
        return { error: true as const };
      }

      await this.db.exec(
        "UPDATE platform_admin_auth_challenges SET consumed_at=now(),email_otp_hash=NULL WHERE id=:id",
        { id: challenge.id },
        tx,
      );
      return {
        session: await this.issue(
          challenge.admin_id,
          challenge.email,
          "admin.login",
          requestId,
          tx,
        ),
      };
    });
    if ("error" in result)
      throw new DomainError(
        "INVALID_CREDENTIALS",
        "Invalid or expired code",
        401,
      );
    return result.session;
  }

  async refresh(refreshToken: string, requestId: string) {
    this.assertCloud();
    return this.db.transaction(async (tx) => {
      const [session] = await this.db.rows(
        "SELECT s.id,s.admin_id,a.email FROM platform_admin_sessions s JOIN platform_admins a ON a.id=s.admin_id WHERE s.refresh_hash=:hash AND s.revoked_at IS NULL AND s.refresh_expires_at>now() AND a.disabled_at IS NULL FOR UPDATE OF s",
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
        "UPDATE platform_admin_sessions SET revoked_at=now() WHERE id=:id",
        { id: session.id },
        tx,
      );
      return this.issue(
        session.admin_id,
        session.email,
        "admin.refresh",
        requestId,
        tx,
      );
    });
  }

  async authenticate(accessToken: string): Promise<PlatformAdminPrincipal> {
    this.assertCloud();
    const [session] = await this.db.rows(
      "SELECT a.id,a.email FROM platform_admin_sessions s JOIN platform_admins a ON a.id=s.admin_id WHERE s.access_hash=:hash AND s.revoked_at IS NULL AND s.access_expires_at>now() AND a.disabled_at IS NULL",
      { hash: hashToken(accessToken) },
    );
    if (!session)
      throw new DomainError("NOT_AUTHORIZED", "Authentication required", 401);
    return { id: session.id, email: session.email };
  }

  async logout(accessToken: string, requestId: string) {
    this.assertCloud();
    await this.db.transaction(async (tx) => {
      const sessions = await this.db.rows(
        "UPDATE platform_admin_sessions SET revoked_at=now() WHERE access_hash=:hash AND revoked_at IS NULL RETURNING admin_id",
        { hash: hashToken(accessToken) },
        tx,
      );
      if (sessions.length)
        await this.audit(
          sessions[0]!.admin_id,
          "admin.logout",
          requestId,
          {},
          tx,
        );
    });
  }

  async getPricing(tx?: Tx): Promise<PlatformPricing> {
    const [row] = await this.db.rows<{
      baseMonthlyMinor: number;
      addonUserMinor: number;
      addonScreenMinor: number;
      addonOutletMinor: number;
      yearlyMonthsBilled: number;
    }>(
      `SELECT base_monthly_minor::int AS "baseMonthlyMinor",
              addon_user_minor::int AS "addonUserMinor",
              addon_screen_minor::int AS "addonScreenMinor",
              addon_outlet_minor::int AS "addonOutletMinor",
              yearly_months_billed::int AS "yearlyMonthsBilled"
       FROM platform_pricing_settings WHERE id='default'`,
      {},
      tx,
    );
    return {
      baseMonthlyMinor: row?.baseMonthlyMinor ?? PLAN_PRICING.baseMonthlyMinor,
      addonUserMinor: row?.addonUserMinor ?? PLAN_PRICING.addonUserMinor,
      addonScreenMinor: row?.addonScreenMinor ?? PLAN_PRICING.addonScreenMinor,
      addonOutletMinor: row?.addonOutletMinor ?? PLAN_PRICING.addonOutletMinor,
      yearlyMonthsBilled:
        row?.yearlyMonthsBilled ?? PLAN_PRICING.yearlyMonthsBilled,
    };
  }

  async updatePricing(
    adminId: string,
    requestId: string,
    input: PlatformPricing,
  ): Promise<PlatformPricing> {
    this.assertCloud();
    return this.db.transaction(async (tx) => {
      await this.db.exec(
        `INSERT INTO platform_pricing_settings(
           id, base_monthly_minor, addon_user_minor, addon_screen_minor, addon_outlet_minor, yearly_months_billed, updated_at
         ) VALUES (
           'default', :baseMonthlyMinor, :addonUserMinor, :addonScreenMinor, :addonOutletMinor, :yearlyMonthsBilled, now()
         )
         ON CONFLICT (id) DO UPDATE SET
           base_monthly_minor = EXCLUDED.base_monthly_minor,
           addon_user_minor = EXCLUDED.addon_user_minor,
           addon_screen_minor = EXCLUDED.addon_screen_minor,
           addon_outlet_minor = EXCLUDED.addon_outlet_minor,
           yearly_months_billed = EXCLUDED.yearly_months_billed,
           updated_at = now()`,
        input,
        tx,
      );
      await this.db.exec(
        "INSERT INTO platform_admin_audit_logs(id,admin_id,action,request_id,payload) VALUES (:id,:admin,'platform.pricing_updated',:request,CAST(:payload AS jsonb))",
        {
          id: randomUUID(),
          admin: adminId,
          request: requestId,
          payload: JSON.stringify(input),
        },
        tx,
      );
      return this.getPricing(tx);
    });
  }

  async tenants() {
    this.assertCloud();
    const pricing = await this.getPricing();
    const rows = await this.db.rows<{
      id: string;
      name: string;
      status: string;
      country: string | null;
      region: string | null;
      phone: string | null;
      createdAt: string;
      outletCount: number;
      userCount: number;
      screenCount: number;
      planTier: PlanTier;
      billingCycle: BillingCycle;
      extraUsers: number;
      extraScreens: number;
      extraOutlets: number;
    }>(
      `SELECT t.id, t.name, t.status, t.country, t.region, t.phone,
              t.created_at AS "createdAt",
              t.plan_tier AS "planTier",
              t.billing_cycle AS "billingCycle",
              t.extra_users::int AS "extraUsers",
              t.extra_screens::int AS "extraScreens",
              t.extra_outlets::int AS "extraOutlets",
              (SELECT COUNT(*)::int FROM outlets o WHERE o.tenant_id=t.id) AS "outletCount",
              (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id=t.id AND u.disabled_at IS NULL) AS "userCount",
              (SELECT COUNT(*)::int FROM devices d WHERE d.tenant_id=t.id AND d.revoked_at IS NULL) AS "screenCount"
       FROM tenants t
       ORDER BY t.created_at DESC, t.id`,
    );
    return rows.map((row) => {
      const ent = computeTenantEntitlements(
        {
          planTier: row.planTier === "free" ? "free" : "base",
          billingCycle: row.billingCycle === "yearly" ? "yearly" : "monthly",
          extraUsers: Number(row.extraUsers || 0),
          extraScreens: Number(row.extraScreens || 0),
          extraOutlets: Number(row.extraOutlets || 0),
        },
        {
          outlets: Number(row.outletCount || 0),
          users: Number(row.userCount || 0),
          screens: Number(row.screenCount || 0),
        },
        pricing,
      );
      return {
        ...row,
        monthlyPriceMinor: ent.monthlyPriceMinor,
        yearlyPriceMinor: ent.yearlyPriceMinor,
        billedPriceMinor: ent.billedPriceMinor,
        limits: ent.limits,
        usage: ent.usage,
      };
    });
  }

  async updateTenantPlan(
    adminId: string,
    requestId: string,
    tenantId: string,
    input: {
      planTier: PlanTier;
      billingCycle?: BillingCycle;
      extraUsers: number;
      extraScreens: number;
      extraOutlets: number;
    },
  ) {
    this.assertCloud();
    const isFree = input.planTier === "free";
    const billingCycle: BillingCycle =
      input.billingCycle === "yearly" ? "yearly" : "monthly";
    const extraUsers = isFree ? 0 : input.extraUsers;
    const extraScreens = isFree ? 0 : input.extraScreens;
    const extraOutlets = isFree ? 0 : input.extraOutlets;
    return this.db.transaction(async (tx) => {
      const pricing = await this.getPricing(tx);
      const [updated] = await this.db.rows<{ id: string; name: string }>(
        `UPDATE tenants
         SET plan_tier=:planTier,
             billing_cycle=:billingCycle,
             extra_users=:extraUsers,
             extra_screens=:extraScreens,
             extra_outlets=:extraOutlets
         WHERE id=:tenantId
         RETURNING id, name`,
        {
          tenantId,
          planTier: input.planTier,
          billingCycle,
          extraUsers,
          extraScreens,
          extraOutlets,
        },
        tx,
      );
      if (!updated)
        throw new DomainError("NOT_FOUND", "Tenant not found", 404);
      await this.db.exec(
        "INSERT INTO platform_admin_audit_logs(id,admin_id,action,request_id,payload) VALUES (:id,:admin,'tenant.plan_updated',:request,CAST(:payload AS jsonb))",
        {
          id: randomUUID(),
          admin: adminId,
          request: requestId,
          payload: JSON.stringify({
            tenantId,
            planTier: input.planTier,
            billingCycle,
            extraUsers,
            extraScreens,
            extraOutlets,
          }),
        },
        tx,
      );
      const ent = computeTenantEntitlements(
        {
          planTier: input.planTier,
          billingCycle,
          extraUsers,
          extraScreens,
          extraOutlets,
        },
        undefined,
        pricing,
      );
      return { tenant: updated, entitlements: ent };
    });
  }

  async registerTenant(
    requestId: string,
    input: {
      tenantName: string;
      outletName: string;
      ownerEmail: string;
      ownerPassword: string;
      country: string;
      region?: string;
      phone?: string;
      planTier?: PlanTier;
      billingCycle?: BillingCycle;
      extraUsers?: number;
      extraScreens?: number;
      extraOutlets?: number;
    },
  ) {
    this.assertCloud();
    const planTier: PlanTier = input.planTier === "base" ? "base" : "free";
    const billingCycle: BillingCycle =
      input.billingCycle === "yearly" ? "yearly" : "monthly";
    const initialStatus = planTier === "free" ? "active" : "pending_payment";
    return this.db.transaction(async (tx) => {
      const pricing = await this.getPricing(tx);
      const created = await this.provisionTenant(
        { ...input, planTier, billingCycle },
        initialStatus,
        tx,
      );
      await this.db.exec(
        "INSERT INTO platform_admin_audit_logs(id,admin_id,action,request_id,payload) VALUES (:id,NULL,'tenant.registration_submitted',:request,CAST(:payload AS jsonb))",
        {
          id: randomUUID(),
          request: requestId,
          payload: JSON.stringify({
            tenantId: created.tenant.id,
            outletId: created.outlet.id,
            planTier,
            billingCycle,
          }),
        },
        tx,
      );
      await this.enqueueRegistrationEmails(created, tx);
      return {
        ...created,
        status: initialStatus,
        entitlements: computeTenantEntitlements(
          {
            planTier,
            billingCycle,
            extraUsers: input.extraUsers,
            extraScreens: input.extraScreens,
            extraOutlets: input.extraOutlets,
          },
          undefined,
          pricing,
        ),
      };
    });
  }

  async createTenant(
    adminId: string,
    requestId: string,
    input: {
      tenantName: string;
      outletName: string;
      ownerEmail: string;
      ownerPassword: string;
      country?: string;
      region?: string;
      phone?: string;
    },
  ) {
    this.assertCloud();
    return this.db.transaction(async (tx) => {
      const created = await this.provisionTenant(input, "active", tx);
      await this.db.exec(
        "INSERT INTO platform_admin_audit_logs(id,admin_id,action,request_id,payload) VALUES (:id,:admin,'tenant.created',:request,CAST(:payload AS jsonb))",
        {
          id: randomUUID(),
          admin: adminId,
          request: requestId,
          payload: JSON.stringify({
            tenantId: created.tenant.id,
            outletId: created.outlet.id,
            ownerUserId: created.owner.id,
          }),
        },
        tx,
      );
      return created;
    });
  }

  async activateTenant(adminId: string, requestId: string, tenantId: string) {
    this.assertCloud();
    return this.db.transaction(async (tx) => {
      const [tenant] = await this.db.rows(
        "UPDATE tenants SET status='active' WHERE id=:tenant AND status IN ('pending_payment','payment_failed') RETURNING id,name",
        { tenant: tenantId },
        tx,
      );
      if (!tenant) {
        const [existing] = await this.db.rows(
          "SELECT id,name,status FROM tenants WHERE id=:tenant",
          { tenant: tenantId },
          tx,
        );
        if (!existing)
          throw new DomainError(
            "NOT_FOUND",
            "Tenant registration not found",
            404,
          );
        if (existing.status === "active")
          return {
            tenant: { id: existing.id, name: existing.name },
            status: "active" as const,
          };
        throw new DomainError(
          "CONFLICT",
          "This tenant cannot be activated from its current status",
          409,
        );
      }
      await this.db.exec(
        "INSERT INTO platform_admin_audit_logs(id,admin_id,action,request_id,payload) VALUES (:id,:admin,'tenant.activated',:request,CAST(:payload AS jsonb))",
        {
          id: randomUUID(),
          admin: adminId,
          request: requestId,
          payload: JSON.stringify({ tenantId }),
        },
        tx,
      );
      return {
        tenant: { id: tenant.id, name: tenant.name },
        status: "active" as const,
      };
    });
  }

  private async provisionTenant(
    input: {
      tenantName: string;
      outletName: string;
      ownerEmail: string;
      ownerPassword: string;
      country?: string;
      region?: string;
      phone?: string;
      planTier?: PlanTier;
      billingCycle?: BillingCycle;
      extraUsers?: number;
      extraScreens?: number;
      extraOutlets?: number;
    },
    status: "active" | "pending_payment",
    tx: Tx,
  ) {
    const tenantId = randomUUID(),
      outletId = randomUUID(),
      userId = randomUUID(),
      roleId = randomUUID(),
      defaultStationId = randomUUID(),
      email = input.ownerEmail.trim().toLowerCase(),
      resolvedOutletName = input.outletName?.trim() || "Main Outlet",
      initialAddress = [input.region?.trim(), input.country?.trim()]
        .filter(Boolean)
        .join(", "),
      planTier: PlanTier = input.planTier === "free" ? "free" : "base",
      billingCycle: BillingCycle =
        input.billingCycle === "yearly" ? "yearly" : "monthly",
      extraUsers = planTier === "free" ? 0 : Math.max(0, input.extraUsers ?? 0),
      extraScreens =
        planTier === "free" ? 0 : Math.max(0, input.extraScreens ?? 0),
      extraOutlets =
        planTier === "free" ? 0 : Math.max(0, input.extraOutlets ?? 0);
    await this.db.exec(
      "INSERT INTO tenants(id,name,status,country,region,phone,plan_tier,billing_cycle,extra_users,extra_screens,extra_outlets) VALUES (:id,:name,:status,:country,:region,:phone,:planTier,:billingCycle,:extraUsers,:extraScreens,:extraOutlets);INSERT INTO outlets(id,tenant_id,name,address,contact_phone,contact_email,contact_person) VALUES (:outlet,:id,:outletName,:outletAddress,:outletPhone,:outletEmail,:outletPerson);INSERT INTO stations(id,tenant_id,outlet_id,name) VALUES (:station,:id,:outlet,'Order Till');INSERT INTO users(id,tenant_id,email,password_hash) VALUES (:user,:id,:email,:password);INSERT INTO roles(id,tenant_id,name) VALUES (:role,:id,'Owner');INSERT INTO user_outlet_roles(tenant_id,outlet_id,user_id,role_id) VALUES (:id,:outlet,:user,:role);INSERT INTO outlet_authorities(tenant_id,outlet_id,authority_node_id,authority_epoch,mode) VALUES (:id,:outlet,:node,1,:mode)",
      {
        id: tenantId,
        name: input.tenantName,
        status,
        country: input.country ?? null,
        region: input.region?.trim() || null,
        phone: input.phone ?? null,
        planTier,
        billingCycle,
        extraUsers,
        extraScreens,
        extraOutlets,
        outlet: outletId,
        outletName: resolvedOutletName,
        outletAddress: initialAddress,
        outletPhone: input.phone?.trim() || "",
        outletEmail: email,
        outletPerson: input.tenantName,
        station: defaultStationId,
        user: userId,
        email,
        password: hashPassword(input.ownerPassword),
        role: roleId,
        node: this.nodeId,
        mode: `${this.role}_primary`,
      },
      tx,
    );
    for (const permission of ownerPermissions) {
      await this.db.exec(
        "INSERT INTO permissions(code) VALUES (:permission) ON CONFLICT DO NOTHING",
        { permission },
        tx,
      );
      await this.db.exec(
        "INSERT INTO role_permissions(tenant_id,role_id,permission) VALUES (:tenant,:role,:permission)",
        { tenant: tenantId, role: roleId, permission },
        tx,
      );
    }

    return {
      tenant: {
        id: tenantId,
        name: input.tenantName,
        country: input.country ?? null,
        region: input.region?.trim() || null,
        phone: input.phone ?? null,
      },
      outlet: { id: outletId, name: resolvedOutletName },
      owner: { id: userId, email },
    };
  }

  private async enqueueRegistrationEmails(
    created: {
      tenant: {
        id: string;
        name: string;
        country: string | null;
        region: string | null;
        phone: string | null;
      };
      outlet: { id: string; name: string };
      owner: { id: string; email: string };
    },
    tx: Tx,
  ) {
    const admins = await this.db.rows<{ email: string }>(
      "SELECT email FROM platform_admins WHERE disabled_at IS NULL",
      {},
      tx,
    );
    const messages = [
      {
        recipient: created.owner.email,
        subject: "KDSFAC registration received",
        text: `Your KDSFAC workspace "${created.tenant.name}" has been registered. Its status is pending payment activation. A Super Admin has been notified and will review the registration after payment confirmation.`,
      },
      ...admins.map((admin) => ({
        recipient: admin.email,
        subject: "New KDSFAC tenant registration",
        text: [
          "A new KDSFAC tenant registration needs review.",
          `Tenant: ${created.tenant.name}`,
          `Owner: ${created.owner.email}`,
          `Country: ${created.tenant.country}`,
          `Region: ${created.tenant.region ?? "Not provided"}`,
          `Phone: ${created.tenant.phone ?? "Not provided"}`,
          "Status: pending payment activation",
        ].join("\n"),
      })),
    ];
    for (const message of messages)
      await this.db.exec(
        "INSERT INTO platform_email_outbox(id,recipient,subject,text_body) VALUES (:id,:recipient,:subject,:body)",
        {
          id: randomUUID(),
          recipient: message.recipient,
          subject: message.subject,
          body: message.text,
        },
        tx,
      );
  }

  private hashEmailOtp(code: string) {
    return createHmac("sha256", this.requireEncryptionKey())
      .update(`platform-admin-email-otp:${code}`)
      .digest("hex");
  }

  private matchesEmailOtp(code: string, storedHash: string) {
    if (!/^\d{6}$/.test(code)) return false;
    const supplied = Buffer.from(this.hashEmailOtp(code), "hex"),
      expected = Buffer.from(storedHash, "hex");
    return (
      supplied.length === expected.length && timingSafeEqual(supplied, expected)
    );
  }

  private async issue(
    adminId: string,
    email: string,
    action: string,
    requestId: string,
    tx?: Tx,
  ) {
    const accessToken = token(),
      refreshToken = token();
    await this.db.exec(
      "INSERT INTO platform_admin_sessions(id,admin_id,access_hash,refresh_hash,access_expires_at,refresh_expires_at) VALUES (:id,:admin,:access,:refresh,now()+interval '15 minutes',now()+interval '8 hours')",
      {
        id: randomUUID(),
        admin: adminId,
        access: hashToken(accessToken),
        refresh: hashToken(refreshToken),
      },
      tx,
    );
    await this.audit(adminId, action, requestId, {}, tx);
    return {
      admin: { id: adminId, email },
      accessToken,
      refreshToken,
      expiresIn: 900,
    };
  }

  private requireEncryptionKey() {
    if (!this.encryptionKey)
      throw new DomainError(
        "PLATFORM_AUTH_UNAVAILABLE",
        "Platform administrator authentication is not configured",
        503,
      );
    return this.encryptionKey;
  }

  private audit(
    adminId: string,
    action: string,
    requestId: string,
    payload: Record<string, unknown>,
    tx?: Tx,
  ) {
    return this.db.exec(
      "INSERT INTO platform_admin_audit_logs(id,admin_id,action,request_id,payload) VALUES (:id,:admin,:action,:request,CAST(:payload AS jsonb))",
      {
        id: randomUUID(),
        admin: adminId,
        action,
        request: requestId,
        payload: JSON.stringify(payload),
      },
      tx,
    );
  }

  private assertCloud() {
    if (this.role !== "cloud")
      throw new DomainError(
        "PLATFORM_AUTH_UNAVAILABLE",
        "Platform administration is available only on the KDS cloud service",
        503,
      );
  }
}

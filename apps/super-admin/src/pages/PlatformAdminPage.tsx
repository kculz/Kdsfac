import { useRef, useState } from "react";
import { PlatformAdminShell } from "../components/PlatformAdminShell.js";
import type {
  AdminSession,
  PlatformPricing,
  Tenant,
  TenantPlanUpdate,
} from "../types.js";
import { SignInPage } from "./SignInPage.js";
import { MfaPage } from "./MfaPage.js";
import { TenantManagementPage } from "./TenantManagementPage.js";

interface LoginChallenge {
  challengeToken: string;
  admin: { email: string };
  expiresIn: number;
}

export function PlatformAdminPage() {
  const [session, setSession] = useState<AdminSession | null>(null),
    sessionRef = useRef<AdminSession | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]),
    [pricing, setPricing] = useState<PlatformPricing>({
      baseMonthlyMinor: 1000,
      addonUserMinor: 500,
      addonScreenMinor: 800,
      addonOutletMinor: 1000,
      yearlyMonthsBilled: 10,
    }),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [challenge, setChallenge] = useState<LoginChallenge | null>(null),
    [method, setMethod] = useState<"authenticator" | "email">("authenticator"),
    [code, setCode] = useState(""),
    [emailOtpSent, setEmailOtpSent] = useState(false),
    [tenantName, setTenantName] = useState(""),
    [outletName, setOutletName] = useState(""),
    [ownerEmail, setOwnerEmail] = useState(""),
    [ownerPassword, setOwnerPassword] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");

  function saveSession(next: AdminSession | null) {
    sessionRef.current = next;
    setSession(next);
  }

  async function parse(response: Response) {
    const body = response.status === 204 ? undefined : await response.json();
    if (!response.ok)
      throw new Error(
        body?.error?.message ?? "The platform admin request failed",
      );
    return body;
  }

  async function request(path: string, init: RequestInit = {}) {
    const current = sessionRef.current;
    if (!current) throw new Error("Sign in again to continue");
    const send = (accessToken: string) =>
      fetch(`/api/v1/platform${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...init.headers,
          Authorization: `Bearer ${accessToken}`,
        },
      });
    let response = await send(current.accessToken);
    if (response.status === 401) {
      const rotated = await fetch("/api/v1/platform/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (!rotated.ok) {
        saveSession(null);
        setTenants([]);
        throw new Error("Your admin session expired. Sign in again.");
      }
      const refreshed = (await parse(rotated)) as AdminSession;
      saveSession(refreshed);
      response = await send(refreshed.accessToken);
      if (response.status === 401) {
        saveSession(null);
        setTenants([]);
        throw new Error(
          "Your admin session is no longer valid. Sign in again.",
        );
      }
    }
    return parse(response);
  }

  async function loadTenants() {
    const [result, nextPricing] = await Promise.all([
      request("/tenants") as Promise<Tenant[]>,
      request("/pricing").catch(() => null) as Promise<PlatformPricing | null>,
    ]);
    setTenants(result);
    if (nextPricing) setPricing(nextPricing);
  }

  async function savePricing(nextPricing: PlatformPricing) {
    setBusy(true);
    setMessage("");
    try {
      const saved = (await request("/pricing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextPricing),
      })) as PlatformPricing;
      setPricing(saved);
      await loadTenants();
      setMessage("Platform pricing updated");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function updatePlan(tenant: Tenant, plan: TenantPlanUpdate) {
    setBusy(true);
    setMessage("");
    try {
      await request(`/tenants/${tenant.id}/plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(plan),
      });
      await loadTenants();
      setMessage(`${tenant.name} plan updated`);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function activateTenant(tenant: Tenant) {
    setBusy(true);
    setMessage("");
    try {
      await request(`/tenants/${tenant.id}/activate`, { method: "POST" });
      await loadTenants();
      setMessage(`${tenant.name} activated`);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function login(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/platform/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const nextChallenge = (await parse(response)) as LoginChallenge;
      setChallenge(nextChallenge);
      setMethod("authenticator");
      setEmailOtpSent(false);
      setPassword("");
      setCode("");
      setEmail(nextChallenge.admin.email);
      setMessage("Password verified. Complete the second step to continue.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function sendEmailOtp() {
    if (!challenge) return false;
    setBusy(true);
    setMessage("");
    try {
      await parse(
        await fetch("/api/v1/platform/auth/email-otp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challengeToken: challenge.challengeToken }),
        }),
      );
      setEmailOtpSent(true);
      setCode("");
      setMessage(`A verification code was sent to ${challenge.admin.email}.`);
      return true;
    } catch (error) {
      setMessage((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function verifyLogin(event: React.SubmitEvent) {
    event.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setMessage("");
    try {
      const authenticated = (await parse(
        await fetch("/api/v1/platform/auth/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            challengeToken: challenge.challengeToken,
            method,
            code,
          }),
        }),
      )) as AdminSession;
      saveSession(authenticated);
      setChallenge(null);
      setCode("");
      setEmailOtpSent(false);
      await loadTenants();
      setMessage("Signed in securely");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function cancelChallenge() {
    setChallenge(null);
    setCode("");
    setEmailOtpSent(false);
    setPassword("");
    setMessage("Verification canceled. Sign in again to continue.");
  }

  async function createTenant(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await request("/tenants", {
        method: "POST",
        body: JSON.stringify({
          tenantName,
          outletName,
          ownerEmail,
          ownerPassword,
        }),
      });
      setTenantName("");
      setOutletName("");
      setOwnerEmail("");
      setOwnerPassword("");
      await loadTenants();
      setMessage("Tenant and initial outlet owner created");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    const current = sessionRef.current;
    setBusy(true);
    let confirmed = true;
    try {
      if (current) {
        const response = await fetch("/api/v1/platform/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${current.accessToken}` },
        });
        confirmed = response.ok;
      }
    } catch {
      confirmed = false;
    } finally {
      saveSession(null);
      setTenants([]);
      setPassword("");
      setCode("");
      setChallenge(null);
      setEmailOtpSent(false);
      setBusy(false);
      setMessage(
        confirmed
          ? "Signed out"
          : "Signed out locally; server logout could not be confirmed.",
      );
    }
  }

  return (
    <PlatformAdminShell
      session={session}
      busy={busy}
      message={challenge ? "" : message}
      onLogout={() => void logout()}
    >
      {session ? (
        <TenantManagementPage
          tenants={tenants}
          pricing={pricing}
          busy={busy}
          tenantName={tenantName}
          outletName={outletName}
          ownerEmail={ownerEmail}
          ownerPassword={ownerPassword}
          onRefresh={() =>
            void loadTenants().catch((error) => setMessage(error.message))
          }
          onActivate={(tenant) => void activateTenant(tenant)}
          onUpdatePlan={updatePlan}
          onSavePricing={savePricing}
          onTenantNameChange={setTenantName}
          onOutletNameChange={setOutletName}
          onOwnerEmailChange={setOwnerEmail}
          onOwnerPasswordChange={setOwnerPassword}
          onCreateTenant={(event) => void createTenant(event)}
        />
      ) : challenge ? (
        <MfaPage
          email={challenge.admin.email}
          method={method}
          code={code}
          busy={busy}
          emailOtpSent={emailOtpSent}
          message={message}
          onMethodChange={(nextMethod) => {
            setMethod(nextMethod);
            setCode("");
          }}
          onCodeChange={setCode}
          onSendEmailOtp={sendEmailOtp}
          onSubmit={(event) => void verifyLogin(event)}
          onBack={cancelChallenge}
        />
      ) : (
        <SignInPage
          email={email}
          password={password}
          busy={busy}
          onEmailChange={setEmail}
          onPasswordChange={setPassword}
          onSubmit={(event) => void login(event)}
        />
      )}
    </PlatformAdminShell>
  );
}

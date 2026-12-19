import { PasswordInput } from "./PasswordInput.js";

export function TenantCreationForm({
  busy,
  tenantName,
  outletName,
  ownerEmail,
  ownerPassword,
  onTenantNameChange,
  onOutletNameChange,
  onOwnerEmailChange,
  onOwnerPasswordChange,
  onSubmit,
}: {
  busy: boolean;
  tenantName: string;
  outletName: string;
  ownerEmail: string;
  ownerPassword: string;
  onTenantNameChange: (value: string) => void;
  onOutletNameChange: (value: string) => void;
  onOwnerEmailChange: (value: string) => void;
  onOwnerPasswordChange: (value: string) => void;
  onSubmit: (event: React.SubmitEvent) => void;
}) {
  return (
    <section className="platform-admin-card platform-admin-create-card">
      <span className="platform-admin-eyebrow">DIRECT PROVISIONING</span>
      <h2>Create a tenant</h2>
      <p className="platform-admin-create-description">
        Create a workspace and its first outlet owner. Use self-registration for
        tenants who should complete their own onboarding.
      </p>
      <form onSubmit={onSubmit}>
        <label>
          Business / tenant name
          <input
            required
            maxLength={100}
            value={tenantName}
            onChange={(event) => onTenantNameChange(event.target.value)}
          />
        </label>
        <label>
          Initial outlet name
          <input
            required
            maxLength={100}
            value={outletName}
            onChange={(event) => onOutletNameChange(event.target.value)}
          />
        </label>
        <label>
          First owner email
          <input
            type="email"
            autoComplete="off"
            placeholder="owner@business.com"
            required
            value={ownerEmail}
            onChange={(event) => onOwnerEmailChange(event.target.value)}
          />
        </label>
        <div className="platform-admin-password-field">
          <label htmlFor="initial-owner-password">Initial owner password</label>
          <PasswordInput
            id="initial-owner-password"
            autoComplete="new-password"
            placeholder="At least 12 characters"
            minLength={12}
            maxLength={256}
            required
            value={ownerPassword}
            onChange={(event) => onOwnerPasswordChange(event.target.value)}
          />
        </div>
        <button disabled={busy}>Create tenant and owner</button>
      </form>
    </section>
  );
}

import { PasswordInput } from "../components/PasswordInput.js";

export function SignInPage({
  email,
  password,
  busy,
  onEmailChange,
  onPasswordChange,
  onSubmit,
}: {
  email: string;
  password: string;
  busy: boolean;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: React.SubmitEvent) => void;
}) {
  return (
    <section className="platform-admin-card platform-admin-login">
      <span className="platform-admin-eyebrow">SUPER ADMINISTRATOR</span>
      <h1>Welcome back.</h1>
      <p>Sign in to securely manage KDSFAC tenants and workspace access.</p>
      <form onSubmit={onSubmit}>
        <label>
          Administrator email
          <input
            type="email"
            autoComplete="username"
            placeholder="admin@kdsfac.co.zw"
            required
            value={email}
            onChange={(event) => onEmailChange(event.target.value)}
          />
        </label>
        <div className="platform-admin-password-field">
          <label htmlFor="platform-admin-password">Password</label>
          <PasswordInput
            id="platform-admin-password"
            autoComplete="current-password"
            placeholder="Enter your administrator password"
            required
            value={password}
            onChange={(event) => onPasswordChange(event.target.value)}
          />
        </div>
        <button disabled={busy}>{busy ? "Signing in…" : "Continue"}</button>
      </form>
    </section>
  );
}

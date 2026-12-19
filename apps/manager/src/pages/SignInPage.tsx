import { PasswordInput } from "../components/PasswordInput.js";

export function SignInPage({
  email,
  password,
  busy,
  errorMessage,
  onChangeEmail,
  onChangePassword,
  onSubmit,
}: {
  email: string;
  password: string;
  busy: boolean;
  errorMessage?: string;
  onChangeEmail: (value: string) => void;
  onChangePassword: (value: string) => void;
  onSubmit: (event: React.SubmitEvent) => void;
}) {
  return (
    <section className="signin-page">
      <div className="signin-copy">
        <p className="eyebrow">TENANT MANAGEMENT</p>
        <h2>Sign in to your backoffice</h2>
        <p className="muted">
          Sign in with your email and password. Your role determines which
          management features are available.
        </p>
      </div>
      <form className="signin-form" onSubmit={onSubmit}>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(event) => onChangeEmail(event.target.value)}
            placeholder="name@business.com"
            autoComplete="username"
            required
          />
        </label>
        <div className="password-field-group">
          <label htmlFor="manager-password">Password</label>
          <PasswordInput
            id="manager-password"
            value={password}
            onChange={(event) => onChangePassword(event.target.value)}
            placeholder="Enter your password"
            autoComplete="current-password"
            required
          />
        </div>
        {errorMessage && (
          <div className="signin-error-alert" role="alert">
            {errorMessage}
          </div>
        )}
        <button disabled={busy}>
          {busy ? "Signing in…" : "Sign in to manager portal"}{" "}
          <span aria-hidden="true">→</span>
        </button>
        <p className="muted signin-help">
          You will choose an outlet after sign-in if you have access to more
          than one.
        </p>
        <p className="muted signin-help">
          New to KDSFAC? <a href="/register">Register your tenant</a>
        </p>
      </form>
    </section>
  );
}

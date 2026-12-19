import { useEffect, useState } from "react";

type VerificationMethod = "authenticator" | "email";

export function MfaPage({
  email,
  method,
  code,
  busy,
  emailOtpSent,
  message,
  onMethodChange,
  onCodeChange,
  onSendEmailOtp,
  onSubmit,
  onBack,
}: {
  email: string;
  method: VerificationMethod;
  code: string;
  busy: boolean;
  emailOtpSent: boolean;
  message: string;
  onMethodChange: (method: VerificationMethod) => void;
  onCodeChange: (value: string) => void;
  onSendEmailOtp: () => Promise<boolean>;
  onSubmit: (event: React.SubmitEvent) => void;
  onBack: () => void;
}) {
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (!resendIn) return;
    const timer = window.setTimeout(
      () => setResendIn((remaining) => remaining - 1),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  async function sendEmailCode() {
    if (await onSendEmailOtp()) setResendIn(60);
  }

  return (
    <section className="platform-admin-card platform-admin-login">
      <span className="platform-admin-eyebrow">SECOND-STEP VERIFICATION</span>
      <h1>Verify it’s you.</h1>
      <p>
        Your password is verified. Complete sign-in for <strong>{email}</strong>{" "}
        with one of these methods.
      </p>
      <div
        className="platform-admin-factor-switch"
        role="group"
        aria-label="Verification method"
      >
        <button
          type="button"
          aria-pressed={method === "authenticator"}
          className={method === "authenticator" ? "is-selected" : ""}
          onClick={() => onMethodChange("authenticator")}
        >
          Authenticator app
        </button>
        <button
          type="button"
          aria-pressed={method === "email"}
          className={method === "email" ? "is-selected" : ""}
          onClick={() => onMethodChange("email")}
        >
          Email code
        </button>
      </div>
      {method === "authenticator" ? (
        <form onSubmit={onSubmit}>
          <label htmlFor="platform-admin-totp-code">Authenticator code</label>
          <input
            id="platform-admin-totp-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            pattern="[0-9]{6}"
            minLength={6}
            maxLength={6}
            required
            value={code}
            onChange={(event) =>
              onCodeChange(event.target.value.replace(/\D/g, "").slice(0, 6))
            }
          />
          <button disabled={busy || code.length !== 6}>
            {busy ? "Verifying…" : "Verify and continue"}
          </button>
        </form>
      ) : (
        <div className="platform-admin-email-factor">
          <p>
            We’ll send a one-time code to <strong>{email}</strong>. It expires
            after five minutes.
          </p>
          {!emailOtpSent ? (
            <button
              type="button"
              className="platform-admin-email-send"
              disabled={busy}
              onClick={() => void sendEmailCode()}
            >
              {busy ? "Sending…" : "Send email code"}
            </button>
          ) : (
            <>
              <form onSubmit={onSubmit}>
                <label htmlFor="platform-admin-email-code">
                  Email verification code
                </label>
                <input
                  id="platform-admin-email-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  pattern="[0-9]{6}"
                  minLength={6}
                  maxLength={6}
                  required
                  value={code}
                  onChange={(event) =>
                    onCodeChange(
                      event.target.value.replace(/\D/g, "").slice(0, 6),
                    )
                  }
                />
                <button disabled={busy || code.length !== 6}>
                  {busy ? "Verifying…" : "Verify and continue"}
                </button>
              </form>
              <button
                type="button"
                className="platform-admin-resend"
                disabled={busy || resendIn > 0}
                onClick={() => void sendEmailCode()}
              >
                {resendIn > 0
                  ? `Resend available in ${resendIn}s`
                  : "Resend email code"}
              </button>
            </>
          )}
        </div>
      )}
      <button
        type="button"
        className="platform-admin-back"
        onClick={onBack}
        disabled={busy}
      >
        Use a different account
      </button>
      {message && (
        <p className="platform-admin-mfa-message" role="status">
          {message}
        </p>
      )}
    </section>
  );
}

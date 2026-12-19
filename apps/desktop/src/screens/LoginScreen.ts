import type { DesktopState } from "../protocol.js";
import { authLayout } from "../components/AuthLayout.js";
import { escapeHtml } from "../components/html.js";

export function loginScreen(state: DesktopState) {
  const activation = state.activation!;
  const expiry = activation.expiresAt
    ? new Date(activation.expiresAt).toLocaleString()
    : null;
  return authLayout({
    step: "STEP 02 · TEAM SIGN IN",
    title: "Sign in to KDSFAC",
    description: `This desktop is activated for ${escapeHtml(activation.displayName)}.`,
    content: `<div class="activation-summary">
      <span class="summary-icon" aria-hidden="true">✓</span>
      <div><strong>Desktop activated</strong><span>${expiry ? `Access expires ${escapeHtml(expiry)}` : "Ready for your team"}</span></div>
    </div>
    <form id="login" class="auth-form">
      <label for="staff-email">Email</label>
      <input id="staff-email" name="email" type="email" placeholder="name@restaurant.com" autocomplete="username" required>
      <label for="staff-password">Password</label>
      <div class="password-field">
        <input id="staff-password" name="password" type="password" placeholder="Enter your password" autocomplete="current-password" required>
        <button class="password-toggle" type="button" data-password-toggle aria-label="Show password" aria-pressed="false">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12s3.5-7 9-7 9 7 9 7-3.5 7-9 7-9-7-9-7Z"></path><circle cx="12" cy="12" r="2.5"></circle></svg>
        </button>
      </div>
      <button class="primary-action" type="submit"><span>Sign in</span><span aria-hidden="true">→</span></button>
    </form>
    <p class="auth-help">Your manager controls desktop access and station assignments.</p>
    <button class="text-action" type="button" data-action="forget">Use a different activation key</button>`,
  });
}

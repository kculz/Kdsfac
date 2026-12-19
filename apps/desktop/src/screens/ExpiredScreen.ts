import type { DesktopState } from "../protocol.js";
import { authLayout } from "../components/AuthLayout.js";
import { escapeHtml } from "../components/html.js";

export function expiredScreen(state: DesktopState) {
  return authLayout({
    step: "ACCESS PAUSED",
    title: "Desktop activation expired",
    description: `${escapeHtml(state.activation?.displayName ?? "KDS desktop")} needs a renewed activation before the kitchen can continue.`,
    content: `<div class="expired-callout">
      <span class="expired-icon" aria-hidden="true">↻</span>
      <div><strong>Activation expired</strong><p>Your kitchen data and station setup are kept safely on this desktop.</p></div>
    </div>
    <p class="field-help">Ask your manager to renew this desktop in KDS Manager. Its device identity and printer setup will be preserved.</p>
    <button class="primary-action" type="button" data-action="forget"><span>Enter renewed activation key</span><span aria-hidden="true">→</span></button>
    <p class="auth-help">Once renewed, enter the new key here to restore access.</p>`,
  });
}

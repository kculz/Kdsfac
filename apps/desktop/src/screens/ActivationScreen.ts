import { authLayout } from "../components/AuthLayout.js";

export function activationScreen() {
  return authLayout({
    step: "STEP 01 · DESKTOP ACTIVATION",
    title: "Activate this desktop",
    description:
      "Enter the one-time key from your manager to connect this screen to the right outlet.",
    content: `<form id="activate" class="auth-form">
      <label for="activation-key">Activation key</label>
      <div class="input-wrap">
        <span class="input-symbol" aria-hidden="true">⌁</span>
        <input id="activation-key" name="key" type="password" placeholder="Paste your activation key" autocomplete="off" spellcheck="false" required>
      </div>
      <p class="field-help">Your manager has already assigned this desktop to an outlet and kitchen stations.</p>
      <button class="primary-action" type="submit"><span>Activate desktop</span><span aria-hidden="true">→</span></button>
    </form>
    <div class="activation-note">
      <span class="note-icon" aria-hidden="true">i</span>
      <p>No tenant or outlet IDs needed. Your activation key securely supplies the correct workspace.</p>
    </div>
    <p class="auth-help">Need a key? Ask your KDS manager to activate this desktop.</p>`,
  });
}

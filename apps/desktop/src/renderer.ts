import type {
  DesktopBridge,
  DesktopRequest,
  DesktopState,
} from "./protocol.js";
import { escapeHtml } from "./components/html.js";
import { activationScreen } from "./screens/ActivationScreen.js";
import { expiredScreen } from "./screens/ExpiredScreen.js";
import { kitchenScreen } from "./screens/KitchenScreen.js";
import { loginScreen } from "./screens/LoginScreen.js";
declare global {
  interface Window {
    kdsfac: DesktopBridge;
  }
}
const root = document.getElementById("app")!;
let current: DesktopState | null = null,
  busy = false,
  message = "";
async function invoke(request: DesktopRequest) {
  if (busy) return;
  busy = true;
  try {
    const response = await window.kdsfac.invoke(request);
    if (!response.ok) {
      message = response.message;
      const state = await window.kdsfac.invoke({ type: "status" });
      if (state.ok) current = state.state;
    } else {
      current = response.state;
      message = "";
    }
  } catch {
    message = "Desktop service unavailable";
  } finally {
    busy = false;
    render();
  }
}
function render() {
  const content =
    !current || current.phase === "activation"
      ? activationScreen()
      : current.phase === "login"
        ? loginScreen(current)
        : current.phase === "expired"
          ? expiredScreen(current)
          : kitchenScreen(current, message);
  const phaseLabel =
    current?.phase === "ready"
      ? "KITCHEN DISPLAY"
      : current?.phase === "expired"
        ? "ACTIVATION REQUIRED"
        : "DESKTOP SETUP";
  root.innerHTML = `<div class="app-frame">
    <header class="app-header">
      <div class="header-brand" aria-label="KDSFAC Kitchen"><span class="brand-symbol">K</span><strong>KDSFAC</strong><span class="brand-divider"></span><span class="brand-subtitle">KITCHEN</span></div>
      <div class="header-meta"><span class="header-phase">${phaseLabel}</span><span class="header-origin">${escapeHtml(current?.apiOrigin ?? "Connecting to desktop service")}</span></div>
      ${current?.phase === "ready" ? '<button class="header-signout" data-action="logout">Sign out</button>' : ""}
    </header>
    <main class="app-main">${content}${current?.phase !== "ready" && message ? `<p class="global-message" role="status">${escapeHtml(message)}</p>` : ""}</main>
    <footer class="app-footer"><span>Independent by design</span><span>Secure kitchen workstation</span></footer>
  </div>`;
  root
    .querySelector<HTMLFormElement>("#activate")
    ?.addEventListener("submit", (event) => {
      event.preventDefault();
      void invoke({
        type: "activate",
        key: String(
          new FormData(event.currentTarget as HTMLFormElement).get("key"),
        ),
      });
    });
  root
    .querySelector<HTMLFormElement>("#login")
    ?.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      void invoke({
        type: "login",
        input: {
          email: String(form.get("email")),
          password: String(form.get("password")),
        },
      });
    });
  root
    .querySelectorAll<HTMLButtonElement>("[data-password-toggle]")
    .forEach((button) => {
      const input = button
        .closest(".password-field")
        ?.querySelector<HTMLInputElement>("input");
      if (!input) return;
      button.onclick = () => {
        const visible = input.type === "password";
        input.type = visible ? "text" : "password";
        button.setAttribute(
          "aria-label",
          visible ? "Hide password" : "Show password",
        );
        button.setAttribute("aria-pressed", String(visible));
        button.innerHTML = visible
          ? '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"></path><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"></path><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c5.5 0 9 7 9 7a14.5 14.5 0 0 1-3.1 3.9"></path><path d="M6.2 6.2C3.9 7.7 3 12 3 12s3.5 7 9 7a10 10 0 0 0 3-.5"></path></svg>'
          : '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12s3.5-7 9-7 9 7 9 7-3.5 7-9 7-9-7-9-7Z"></path><circle cx="12" cy="12" r="2.5"></circle></svg>';
      };
    });
  root
    .querySelectorAll<HTMLButtonElement>("[data-action]")
    .forEach(
      (button) =>
        (button.onclick = () =>
          void invoke({ type: button.dataset.action } as DesktopRequest)),
    );
  root.querySelectorAll<HTMLButtonElement>("[data-kitchen]").forEach(
    (button) =>
      (button.onclick = () =>
        void invoke({
          type: "kitchen",
          id: button.dataset.id!,
          action: button.dataset.kitchen as "start" | "bump" | "recall",
          expectedVersion: Number(button.dataset.version),
        })),
  );
  root.querySelectorAll<HTMLButtonElement>("[data-resolution]").forEach(
    (button) =>
      (button.onclick = () =>
        void invoke({
          type: button.dataset.resolution as "retry" | "remove",
          operationId: button.dataset.id!,
        })),
  );
}
void invoke({ type: "status" });
setInterval(() => {
  if (current?.phase === "ready" && !busy) void invoke({ type: "status" });
}, 3000);

import type {
  DesktopBridge,
  DesktopRequest,
  DesktopState,
} from "./protocol.js";
declare global {
  interface Window {
    kdsfac: DesktopBridge;
  }
}
const root = document.getElementById("app")!;
let current: DesktopState | null = null,
  busy = false,
  message = "";
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ]!,
  );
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
  const view = current?.view;
  root.innerHTML = `<header><strong>K→F · KDSFAC KITCHEN</strong><span>Desktop display</span>${current?.phase !== "signed_out" && current ? '<button data-action="logout">Sign out</button>' : ""}</header>
  <p class="muted">${escape(current?.apiOrigin ?? "Connecting to desktop service")}</p>
  ${
    !current || current.phase === "signed_out"
      ? `<section><h1>Connect this kitchen display</h1><form id="login">
    <label>Tenant ID<input name="tenantId" value="10000000-0000-4000-8000-000000000001" required></label>
    <label>Outlet ID<input name="outletId" value="10000000-0000-4000-8000-000000000002" required></label>
    <label>Email<input name="email" type="email" required autocomplete="username"></label>
    <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
    <label>Display credential<input name="credential" type="password" autocomplete="off"></label>
    <label class="check"><input name="remember" type="checkbox">Remember display credential with the operating system key store</label>
    <button>Sign in</button></form><p>Leave the display credential blank to claim a manager-approved pairing code after sign-in. A remembered credential requires the checkbox on your next sign-in. Signing in after restart requires connectivity; saved changes replay after the same display authenticates.</p><button data-action="forget">Forget saved display credential</button></section>`
      : current.phase === "pairing"
        ? `<section><h1>Pair this display</h1><form id="pair"><label>Pairing code<input name="code" autocomplete="off" required></label><label class="check"><input name="remember" type="checkbox" required>Save this display with the operating system key store</label><button>Pair display</button></form></section>`
        : `<section><h1>${escape(view!.context.outlet.name)} · Kitchen board</h1><p>${view!.online ? "Connected" : "Offline · changes saved on this display"} · ${view!.queue.length} pending</p><p>${view!.context.server.canWrite ? "Connected to outlet authority" : "Read-only · connect to the assigned authority"}</p>
    <div class="tickets">${
      view!.tickets
        .map(
          (ticket) =>
            `<article><small>#${ticket.orderId.slice(0, 8)} · ${escape(ticket.status)}</small><h2>${ticket.quantity} × ${escape(ticket.name)}</h2><p>${escape(ticket.notes)}</p><div class="actions">${(
              ["start", "bump", "recall"] as const
            )
              .filter(
                (action) =>
                  view!.context.principal.permissions.includes(
                    `kitchen.${action}`,
                  ) &&
                  (action === "start"
                    ? ["queued", "recalled"].includes(ticket.status)
                    : action === "bump"
                      ? ticket.status !== "bumped"
                      : ticket.status === "bumped"),
              )
              .map(
                (action) =>
                  `<button data-kitchen="${action}" data-id="${ticket.itemId}" data-version="${ticket.version}" ${!view!.context.server.canWrite ? "disabled" : ""}>${{ start: "Start preparing", bump: "Bump item", recall: "Recall item" }[action]}</button>`,
              )
              .join("")}</div></article>`,
        )
        .join("") || "<p>No tickets in this station view.</p>"
    }</div></section>
    <section><h2>Synchronization</h2><p>${current.credentialSaved ? "Display credential saved in protected storage" : "Display credential is memory-only. Save it securely before exiting if you do not have a private copy."}</p><button data-action="remember">Save display credential securely</button><button data-action="status">Sync now</button><button data-action="recover">Reload server view</button><p>Queued changes are provisional. Rejections pause the queue until reviewed.</p>${view!.queue.map(({ operation, receipt }) => `<article><strong>${escape(operation.type.replace("kitchen.item.", ""))} · #${operation.aggregateId.slice(0, 8)}</strong><p>${receipt?.error ? escape(receipt.error.message) : "Pending sync"}</p>${receipt && ["rejected", "needs_resolution"].includes(receipt.status) ? `<button data-resolution="retry" data-id="${operation.operationId}">Retry original command</button><button data-resolution="remove" data-id="${operation.operationId}">Remove from local queue</button>` : ""}</article>`).join("")}</section>`
  }
    <p role="status">${escape(message || view?.error || "")}</p>`;
  root
    .querySelector<HTMLFormElement>("#login")
    ?.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      void invoke({
        type: "login",
        input: {
          tenantId: String(form.get("tenantId")),
          outletId: String(form.get("outletId")),
          email: String(form.get("email")),
          password: String(form.get("password")),
        },
        credential: String(form.get("credential")),
        remember: form.has("remember"),
      });
    });
  root
    .querySelector<HTMLFormElement>("#pair")
    ?.addEventListener("submit", (event) => {
      event.preventDefault();
      void invoke({
        type: "pair",
        remember: true,
        code: String(
          new FormData(event.currentTarget as HTMLFormElement).get("code"),
        ),
      });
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

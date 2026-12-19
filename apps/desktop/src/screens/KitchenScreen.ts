import type { DesktopState } from "../protocol.js";
import { escapeHtml } from "../components/html.js";

export function kitchenScreen(state: DesktopState, message: string) {
  const view = state.view;
  if (!view)
    return `<section class="loading-board"><span class="loading-mark">K</span><h1>Preparing your kitchen</h1><p>Loading the latest station view…</p></section>`;
  const tickets = view.tickets
    .map(
      (ticket) => `<article class="ticket-card">
        <div class="ticket-topline"><span>ORDER ${escapeHtml(ticket.orderId.slice(0, 8))}</span><span class="ticket-status">${escapeHtml(ticket.status)}</span></div>
        <h2>${ticket.quantity} × ${escapeHtml(ticket.name)}</h2>
        <p class="ticket-notes">${escapeHtml(ticket.notes || "No special instructions")}</p>
        <div class="ticket-actions">${(["start", "bump", "recall"] as const)
          .filter(
            (action) =>
              view.context.principal.permissions.includes(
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
              `<button class="${action === "start" ? "secondary-action" : "ticket-action"}" data-kitchen="${action}" data-id="${ticket.itemId}" data-version="${ticket.version}" ${!view.context.server.canWrite ? "disabled" : ""}>${{ start: "Start preparing", bump: "Bump item", recall: "Recall item" }[action]}</button>`,
          )
          .join("")}</div>
      </article>`,
    )
    .join("");
  const queue = view.queue.length
    ? view.queue
        .map(
          ({ operation, receipt }) => `<article class="queue-row">
            <div><strong>${escapeHtml(operation.type.replace("kitchen.item.", ""))} · #${escapeHtml(operation.aggregateId.slice(0, 8))}</strong>
            <p>${receipt?.error ? escapeHtml(receipt.error.message) : "Waiting for server confirmation"}</p></div>
            ${
              receipt &&
              ["rejected", "needs_resolution"].includes(receipt.status)
                ? `<div class="queue-actions"><button data-resolution="retry" data-id="${operation.operationId}">Retry</button><button data-resolution="remove" data-id="${operation.operationId}">Remove</button></div>`
                : ""
            }
          </article>`,
        )
        .join("")
    : `<p class="empty-note">No pending changes. Your station is up to date.</p>`;
  return `<div class="kitchen-board">
    <section class="board-heading">
      <div><p class="eyebrow">KITCHEN STATION</p><h1>${escapeHtml(view.context.outlet.name)} · Kitchen board</h1></div>
      <div class="board-stats"><span class="connection-pill ${view.online ? "online" : "offline"}"><i></i>${view.online ? `Connected · ${view.queue.length} pending` : `Offline · changes saved on this display · ${view.queue.length} pending`}</span><span>${view.tickets.length} active items</span></div>
    </section>
    ${!view.context.server.canWrite ? `<p class="readonly-banner">Read only · connect to the assigned outlet authority to update tickets.</p>` : ""}
    ${state.printStatus ? `<p class="print-status" role="status">${escapeHtml(state.printStatus)}</p>` : ""}
    ${view.error ? `<p class="error-banner">${escapeHtml(view.error)}</p>` : ""}
    <section class="ticket-section">
      <div class="section-title"><div><p class="eyebrow">LIVE SERVICE</p><h2>Kitchen tickets</h2></div><button class="secondary-action" data-action="status">Sync now</button></div>
      <div class="tickets">${tickets || `<div class="empty-board"><span aria-hidden="true">✓</span><h3>All caught up</h3><p>No active kitchen items for this station.</p></div>`}</div>
    </section>
    <section class="queue-section">
      <div class="section-title"><div><p class="eyebrow">LOCAL ACTIVITY</p><h2>Sync queue <span class="count-pill">${view.queue.length}</span></h2></div><button class="text-action" data-action="recover">Refresh server view</button></div>
      <p class="queue-description">Pending changes are saved on this desktop and sync when the connection is available.</p>
      ${queue}
    </section>
    <p class="screen-message" role="status">${escapeHtml(message)}</p>
  </div>`;
}

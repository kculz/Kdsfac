import type { PrintJob } from "@kdsfac/contracts";

export function renderKitchenTicket(job: PrintJob) {
  const { ticket } = job;
  const rows = ticket.items
    .map(
      (item) =>
        `<li><strong>${escapeHtml(String(item.quantity))} × ${escapeHtml(item.name)}</strong>${item.notes ? `<p>${escapeHtml(item.notes)}</p>` : ""}</li>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{font:16px/1.35 sans-serif;color:#111;margin:0;padding:16px}header{border-bottom:2px solid #111;padding-bottom:10px}h1{font-size:23px;margin:0 0 5px}p,small{margin:0;color:#333}ul{list-style:none;padding:0;margin:12px 0}li{padding:10px 0;border-bottom:1px dashed #777}li strong{font-size:20px}li p{margin-top:5px;font-size:15px;white-space:pre-wrap}</style></head><body><header><h1>${escapeHtml(ticket.stationName)}</h1><p>Order ${escapeHtml(ticket.orderNumber)}</p><small>${escapeHtml(new Date(ticket.createdAt).toLocaleString())}</small></header><ul>${rows}</ul></body></html>`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character]!;
  });
}

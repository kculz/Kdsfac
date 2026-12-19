import { describe, expect, it } from "vitest";
import { renderKitchenTicket } from "./index.js";

describe("renderKitchenTicket", () => {
  it("escapes all order-provided text before rendering", () => {
    const html = renderKitchenTicket({
      id: "00000000-0000-4000-8000-000000000001",
      printerName: "Kitchen printer",
      transport: "network",
      ticket: {
        ticketId: "00000000-0000-4000-8000-000000000002",
        orderId: "00000000-0000-4000-8000-000000000003",
        orderNumber: "<script>alert(1)</script>",
        stationId: "00000000-0000-4000-8000-000000000004",
        stationName: "Grill & Fry",
        createdAt: "2026-01-01T10:00:00.000Z",
        items: [
          {
            name: "<img src=x onerror=alert(1)>",
            quantity: 2,
            notes: "No <onions> & extra sauce",
          },
        ],
      },
    });

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Grill &amp; Fry");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("No &lt;onions&gt; &amp; extra sauce");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
  });
});

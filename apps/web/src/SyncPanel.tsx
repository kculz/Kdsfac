import { useState } from "react";
import type { DurableView } from "@kdsfac/sync-client";
export function SyncPanel({
  view,
  refresh,
  retry,
  remove,
  recover,
  copyCredential,
}: {
  view: DurableView;
  refresh: () => Promise<void>;
  retry: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  recover: () => Promise<void>;
  copyCredential: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const labels: Record<string, string> = {
    "order.create": "Save order draft",
    "order.amend": "Amend order draft",
    "order.submit": "Submit order",
    "order.cancel": "Cancel order",
    "kitchen.item.start": "Start preparation",
    "kitchen.item.bump": "Bump kitchen item",
    "kitchen.item.recall": "Recall kitchen item",
  };
  const conflicts = view.queue.filter(
    (entry) =>
      entry.receipt &&
      ["rejected", "needs_resolution"].includes(entry.receipt.status),
  );
  return (
    <section className="sync-panel" aria-label="Display synchronization">
      <div className="section-heading">
        <h2>Display synchronization</h2>
        <span>{view.queue.length} pending</span>
      </div>
      <p role="status">
        {view.online ? "Connected" : "Offline · changes saved on this display"}
        {conflicts.length ? " · queue paused for review" : ""}
      </p>
      {view.queue.length > 0 && (
        <p className="notice">
          Pending changes are provisional until the server accepts them. Prices
          and availability may change.
        </p>
      )}
      {!view.online && <p className="muted">{view.error}</p>}
      <div className="ticket-actions">
        <button disabled={busy} onClick={() => void run(refresh)}>
          Sync now
        </button>
        <button
          className="secondary"
          disabled={busy || !view.online}
          onClick={() => void run(recover)}
        >
          Reload server view
        </button>
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await copyCredential();
              setMessage("Reconnect credential copied. Keep it private.");
            })
          }
        >
          Copy reconnect credential
        </button>
      </div>
      <p className="muted">
        After a reload, sign in with this display's credential to recover its
        queue. Credentials are kept in memory.
      </p>
      {view.queue.map(({ operation, receipt }) => (
        <article key={operation.operationId}>
          <div>
            <strong>{labels[operation.type] ?? "Queued change"}</strong>
            <p>
              #{operation.aggregateId.slice(0, 8)} ·{" "}
              {receipt?.status === "needs_resolution"
                ? "Needs review"
                : receipt?.status === "rejected"
                  ? "Rejected"
                  : "Pending sync"}
            </p>
            {receipt?.error && (
              <p role="alert" data-error-code={receipt.error.code}>
                {receipt.error.message}
              </p>
            )}
          </div>
          {receipt &&
            ["rejected", "needs_resolution"].includes(receipt.status) && (
              <div className="ticket-actions">
                <button
                  disabled={busy}
                  onClick={() => void run(() => retry(operation.operationId))}
                >
                  Retry original command
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void run(() => remove(operation.operationId))}
                >
                  Remove from local queue
                </button>
              </div>
            )}
        </article>
      ))}
      <p className="muted">
        Removing a rejected local change does not undo server history. Dependent
        changes may also need review.
      </p>
      <p role="status">{message}</p>
    </section>
  );
}

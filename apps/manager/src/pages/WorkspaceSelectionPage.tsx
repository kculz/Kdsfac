import type { ManagerWorkspace } from "@kdsfac/contracts";

export function WorkspaceSelectionPage({
  workspaces,
  busy,
  message,
  onSelect,
  onBack,
}: {
  workspaces: ManagerWorkspace[];
  busy: boolean;
  message: string;
  onSelect: (tenantId: string, outletId: string) => void;
  onBack: () => void;
}) {
  return (
    <section className="signin-page workspace-selection">
      <div className="signin-copy">
        <p className="eyebrow">WORKSPACE ACCESS</p>
        <h2>Choose an outlet</h2>
        <p className="muted">
          Your role controls which features you can use in the selected
          workspace.
        </p>
      </div>
      <div className="workspace-options">
        {workspaces.map((workspace) => (
          <button
            type="button"
            className="workspace-option"
            key={`${workspace.tenantId}:${workspace.outletId}`}
            disabled={busy}
            onClick={() =>
              onSelect(workspace.tenantId, workspace.outletId)
            }
          >
            <strong>{workspace.tenantName}</strong>
            <span>{workspace.outletName}</span>
          </button>
        ))}
        <button
          type="button"
          className="secondary workspace-back"
          disabled={busy}
          onClick={onBack}
        >
          Use another email
        </button>
        <p className="status" role="status">
          {busy ? "Connecting…" : message}
        </p>
      </div>
    </section>
  );
}

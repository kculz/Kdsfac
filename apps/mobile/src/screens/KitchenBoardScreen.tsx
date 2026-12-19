import type { KitchenAction } from "@kdsfac/contracts";
import { StyleSheet, Text, View } from "react-native";
import type { MobileState } from "../protocol";
import { ActionButton } from "../components/ActionButton";

type KitchenView = NonNullable<MobileState["view"]>;

export function KitchenBoardScreen({
  view,
  busy,
  credentialSaved,
  onSync,
  onRecover,
  onKitchenAction,
  onRetry,
  onRemove,
  onRemember,
  onLogout,
  onForget,
}: {
  view: KitchenView;
  busy: boolean;
  credentialSaved: boolean;
  onSync: () => void;
  onRecover: () => void;
  onKitchenAction: (
    itemId: string,
    action: KitchenAction,
    version: number,
  ) => void;
  onRetry: (operationId: string) => void;
  onRemove: (operationId: string) => void;
  onRemember: () => void;
  onLogout: () => void;
  onForget: () => void;
}) {
  const permissions = view.context.principal.permissions;
  return (
    <>
      <View style={styles.panel}>
        <Text style={styles.step}>LIVE SERVICE</Text>
        <Text style={styles.heading}>{view.context.outlet.name}</Text>
        <Text style={styles.description}>
          {view.online
            ? "Connected to the kitchen"
            : "Offline · changes stay on this display"}
        </Text>
        <Text style={styles.count}>
          {view.queue.length} queued · {view.tickets.length} active items
        </Text>
        {!!view.error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {view.error}
          </Text>
        )}
        {!view.context.server.canWrite && (
          <Text style={styles.error}>
            Connect to the outlet writer before changing tickets.
          </Text>
        )}
        <ActionButton title="Sync now" disabled={busy} onPress={onSync} />
      </View>
      {view.tickets.length === 0 && (
        <View style={styles.emptyPanel}>
          <Text style={styles.emptyCheck}>✓</Text>
          <Text style={styles.heading}>All caught up</Text>
          <Text style={styles.description}>
            No active kitchen items for this station.
          </Text>
        </View>
      )}
      {view.tickets.map((ticket) => (
        <View key={ticket.itemId} style={styles.ticket}>
          <View style={styles.ticketHeader}>
            <Text style={styles.step}>ORDER {ticket.orderId.slice(0, 8)}</Text>
            <Text style={styles.ticketStatus}>{ticket.status}</Text>
          </View>
          <Text style={styles.ticketName}>
            {ticket.quantity} × {ticket.name}
          </Text>
          {!!ticket.notes && (
            <Text style={styles.description}>{ticket.notes}</Text>
          )}
          {view.queue.some(
            (entry) => entry.operation.aggregateId === ticket.itemId,
          ) && <Text style={styles.provisional}>Pending sync</Text>}
          <View style={styles.actions}>
            {(
              [
                "start",
                "bump",
                "recall",
              ] as const satisfies readonly KitchenAction[]
            )
              .filter(
                (action) =>
                  permissions.includes(`kitchen.${action}`) &&
                  (action === "recall"
                    ? ticket.status === "bumped"
                    : action === "start"
                      ? ["queued", "recalled"].includes(ticket.status)
                      : ["queued", "preparing", "recalled"].includes(
                          ticket.status,
                        )),
              )
              .map((action) => (
                <ActionButton
                  key={action}
                  title={
                    action === "start"
                      ? "Start preparation"
                      : action === "bump"
                        ? "Bump item"
                        : "Recall"
                  }
                  disabled={busy || !view.context.server.canWrite}
                  onPress={() =>
                    onKitchenAction(ticket.itemId, action, ticket.version)
                  }
                />
              ))}
          </View>
        </View>
      ))}
      {view.queue.map(({ operation, receipt }) => (
        <View key={operation.operationId} style={styles.queueItem}>
          <Text style={styles.queueName}>{operation.type}</Text>
          <Text style={styles.description}>
            {receipt?.error?.message ??
              receipt?.status ??
              "Awaiting confirmation"}
          </Text>
          {receipt &&
            ["rejected", "needs_resolution"].includes(receipt.status) && (
              <View style={styles.actions}>
                <ActionButton
                  title="Retry original command"
                  disabled={busy}
                  onPress={() => onRetry(operation.operationId)}
                />
                <ActionButton
                  title="Remove from queue"
                  disabled={busy}
                  onPress={() => onRemove(operation.operationId)}
                />
              </View>
            )}
        </View>
      ))}
      <ActionButton
        title="Reload server view"
        disabled={busy}
        onPress={onRecover}
      />
      {!credentialSaved && (
        <ActionButton
          title="Save display credential securely"
          disabled={busy}
          onPress={onRemember}
        />
      )}
      <ActionButton title="Sign out" disabled={busy} onPress={onLogout} />
      <ActionButton
        title="Sign out and forget credential"
        disabled={busy}
        onPress={onForget}
      />
    </>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: 13,
    padding: 20,
    borderWidth: 1,
    borderColor: "#2e4035",
    borderRadius: 16,
    backgroundColor: "#1a2520",
  },
  ticket: {
    gap: 12,
    padding: 18,
    borderWidth: 1,
    borderColor: "#32443a",
    borderRadius: 15,
    backgroundColor: "#17221d",
  },
  ticketHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  ticketStatus: {
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#2a382b",
    color: "#d0e5b0",
    fontSize: 11,
    textTransform: "capitalize",
  },
  ticketName: { color: "#f3f6f2", fontSize: 20, fontWeight: "700" },
  step: { color: "#b9ee6a", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  heading: { color: "#f3f6f2", fontSize: 21, fontWeight: "700" },
  description: { color: "#a8b8ac", fontSize: 13, lineHeight: 19 },
  count: { color: "#d4e4d8", fontSize: 13, fontWeight: "600" },
  error: { color: "#ffb6a8", fontSize: 13, lineHeight: 19 },
  actions: { gap: 9, marginTop: 4 },
  emptyPanel: {
    alignItems: "center",
    gap: 8,
    padding: 28,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#3b4e40",
    borderRadius: 16,
    backgroundColor: "#141e19",
  },
  emptyCheck: { color: "#b9ee6a", fontSize: 25 },
  provisional: { color: "#d4c184", fontSize: 12 },
  queueItem: {
    gap: 8,
    padding: 16,
    borderWidth: 1,
    borderColor: "#2e4035",
    borderRadius: 14,
    backgroundColor: "#141e19",
  },
  queueName: { color: "#e5ede6", fontSize: 13, fontWeight: "600" },
});

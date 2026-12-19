import { StyleSheet, Text, View } from "react-native";
import { ActionButton } from "../components/ActionButton";
import { TextField } from "../components/TextField";

export function PairingScreen({
  code,
  busy,
  onChangeCode,
  onPair,
  onLogout,
  onForget,
}: {
  code: string;
  busy: boolean;
  onChangeCode: (value: string) => void;
  onPair: () => void;
  onLogout: () => void;
  onForget: () => void;
}) {
  return (
    <View style={styles.panel}>
      <Text style={styles.step}>02 / DISPLAY PAIRING</Text>
      <Text style={styles.heading}>Pair this station</Text>
      <Text style={styles.description}>
        Ask a manager for a one-time pairing code. The display credential is
        saved in protected device storage.
      </Text>
      <TextField
        label="One-time pairing code"
        value={code}
        onChangeText={onChangeCode}
        secret
        editable={!busy}
      />
      <ActionButton
        title="Pair and save securely"
        disabled={busy || !code.trim()}
        onPress={onPair}
      />
      <View style={styles.accountActions}>
        <ActionButton title="Sign out" disabled={busy} onPress={onLogout} />
        <ActionButton
          title="Sign out and forget credential"
          disabled={busy}
          onPress={onForget}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: 14,
    padding: 20,
    borderWidth: 1,
    borderColor: "#2e4035",
    borderRadius: 16,
    backgroundColor: "#1a2520",
  },
  step: { color: "#b9ee6a", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  heading: { color: "#f3f6f2", fontSize: 21, fontWeight: "700" },
  description: { color: "#a8b8ac", fontSize: 13, lineHeight: 19 },
  accountActions: { gap: 9, marginTop: 4 },
});

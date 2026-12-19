import { StyleSheet, Switch, Text, View } from "react-native";
import { ActionButton } from "../components/ActionButton";
import { TextField } from "../components/TextField";

export function ConnectScreen({
  origin,
  tenantId,
  outletId,
  email,
  password,
  credential,
  remember,
  busy,
  onChangeOrigin,
  onChangeTenantId,
  onChangeOutletId,
  onChangeEmail,
  onChangePassword,
  onChangeCredential,
  onChangeRemember,
  onSubmit,
}: {
  origin: string;
  tenantId: string;
  outletId: string;
  email: string;
  password: string;
  credential: string;
  remember: boolean;
  busy: boolean;
  onChangeOrigin: (value: string) => void;
  onChangeTenantId: (value: string) => void;
  onChangeOutletId: (value: string) => void;
  onChangeEmail: (value: string) => void;
  onChangePassword: (value: string) => void;
  onChangeCredential: (value: string) => void;
  onChangeRemember: (value: boolean) => void;
  onSubmit: () => void;
}) {
  return (
    <View style={styles.panel}>
      <View style={styles.stepRow}>
        <Text style={styles.step}>01 / CONNECT</Text>
        <Text style={styles.secure}>● Secure sign in</Text>
      </View>
      <Text style={styles.heading}>Connect your kitchen</Text>
      <Text style={styles.description}>
        Sign in to your outlet. Pairing is managed separately by your KDS
        manager.
      </Text>
      <TextField
        label="API address"
        value={origin}
        onChangeText={onChangeOrigin}
        editable={!busy}
        keyboardType="url"
      />
      <TextField
        label="Tenant ID"
        value={tenantId}
        onChangeText={onChangeTenantId}
        editable={!busy}
      />
      <TextField
        label="Outlet ID"
        value={outletId}
        onChangeText={onChangeOutletId}
        editable={!busy}
      />
      <TextField
        label="Work email"
        value={email}
        onChangeText={onChangeEmail}
        editable={!busy}
        keyboardType="email-address"
      />
      <TextField
        label="Password"
        value={password}
        onChangeText={onChangePassword}
        editable={!busy}
        secret
      />
      <TextField
        label="Display credential (optional)"
        value={credential}
        onChangeText={onChangeCredential}
        editable={!busy}
        secret
      />
      <View style={styles.rememberRow}>
        <Switch
          accessibilityLabel="Remember display credential securely"
          value={remember}
          onValueChange={onChangeRemember}
          disabled={busy}
        />
        <Text style={styles.rememberText}>
          Remember display credential securely
        </Text>
      </View>
      <ActionButton
        title="Connect to kitchen  →"
        disabled={busy}
        onPress={onSubmit}
      />
      <Text style={styles.footnote}>
        Station assignments are managed separately in KDS Manager.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: 15,
    padding: 22,
    borderWidth: 1,
    borderColor: "#2e4035",
    borderRadius: 18,
    backgroundColor: "#1a2520",
  },
  stepRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  step: { color: "#b9ee6a", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  secure: { color: "#a9b9ae", fontSize: 10 },
  heading: { color: "#f3f6f2", fontSize: 23, fontWeight: "700" },
  description: { color: "#a8b8ac", fontSize: 13, lineHeight: 19 },
  rememberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
  },
  rememberText: { flex: 1, color: "#d5e0d7", fontSize: 13 },
  footnote: { color: "#91a196", fontSize: 11, lineHeight: 17 },
});

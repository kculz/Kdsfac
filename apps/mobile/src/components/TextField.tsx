import { StyleSheet, Text, TextInput, View } from "react-native";

export function TextField({
  label,
  value,
  onChangeText,
  secret = false,
  editable = true,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  secret?: boolean;
  editable?: boolean;
  keyboardType?: "default" | "email-address" | "url";
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={secret}
        editable={editable}
        keyboardType={keyboardType}
        autoComplete={keyboardType === "email-address" ? "email" : "off"}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  label: { color: "#dce9df", fontSize: 14, fontWeight: "600" },
  input: {
    minHeight: 49,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: "#3d5347",
    borderRadius: 9,
    backgroundColor: "#101915",
    color: "#f3f6f2",
    fontSize: 15,
  },
});

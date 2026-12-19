import { useEffect, useRef, useState } from "react";
import { AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { KitchenAction } from "@kdsfac/contracts";
import { ConnectScreen } from "../src/screens/ConnectScreen";
import { KitchenBoardScreen } from "../src/screens/KitchenBoardScreen";
import { PairingScreen } from "../src/screens/PairingScreen";
import { MobileController } from "../src/controller";
import { MobileVault } from "../src/vault";
import type { MobileRequest, MobileState } from "../src/protocol";

export default function Kitchen() {
  const controller = useRef<MobileController | null>(null);
  const active = useRef(false);
  const mounted = useRef(true);
  const [state, setState] = useState<MobileState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState(
    process.env.EXPO_PUBLIC_API_URL ?? (__DEV__ ? "http://10.0.2.2:4000" : ""),
  );
  const [tenantId, setTenantId] = useState("");
  const [outletId, setOutletId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [credential, setCredential] = useState("");
  const [remember, setRemember] = useState(false);
  const [code, setCode] = useState("");

  async function execute(request: MobileRequest, quiet = false) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    if (!quiet) setError("");
    try {
      if (request.type === "login") {
        controller.current?.close();
        controller.current = new MobileController(
          origin.trim(),
          new MobileVault(),
        );
      }
      const next = await controller.current!.execute(request);
      if (mounted.current) {
        setState(next);
        if (request.type === "login") {
          setPassword("");
          setCredential("");
        }
        if (request.type === "pair") setCode("");
      }
    } catch (caught) {
      if (mounted.current) {
        setError(
          caught instanceof Error
            ? caught.message
            : "Unable to complete action",
        );
        try {
          setState(
            (await controller.current?.execute({ type: "status" })) ?? null,
          );
        } catch {
          setState(null);
        }
      }
    } finally {
      active.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => {
      if (AppState.currentState === "active" && controller.current)
        void execute({ type: "status" }, true);
    }, 5000);
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active" && controller.current)
        void execute({ type: "status" }, true);
    });
    return () => {
      mounted.current = false;
      clearInterval(timer);
      subscription.remove();
      controller.current?.close();
    };
  }, []);

  const connectedState = state && state.phase !== "signed_out" ? state : null;
  const connected = connectedState !== null;
  const view = state?.view;
  const submitLogin = () =>
    void execute({
      type: "login",
      input: {
        tenantId: tenantId.trim(),
        outletId: outletId.trim(),
        email: email.trim(),
        password,
      },
      credential,
      remember,
    });

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <View style={styles.brandMark}>
            <Text style={styles.brandMarkText}>K</Text>
          </View>
          <View>
            <Text style={styles.brandTitle}>KDSFAC</Text>
            <Text style={styles.brandCaption}>KITCHEN DISPLAY</Text>
          </View>
        </View>
        <View style={styles.intro}>
          <Text style={styles.eyebrow}>
            {connected ? "KITCHEN OPERATIONS" : "WELCOME TO YOUR KITCHEN"}
          </Text>
          <Text style={styles.title}>
            {connected ? "Your station, in sync." : "Service starts here."}
          </Text>
          <Text style={styles.subtitle}>
            {connected
              ? (state?.apiOrigin ?? "")
              : "A clear, reliable view of every order moving through your kitchen."}
          </Text>
        </View>
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {!connected ? (
          <ConnectScreen
            origin={origin}
            tenantId={tenantId}
            outletId={outletId}
            email={email}
            password={password}
            credential={credential}
            remember={remember}
            busy={busy}
            onChangeOrigin={setOrigin}
            onChangeTenantId={setTenantId}
            onChangeOutletId={setOutletId}
            onChangeEmail={setEmail}
            onChangePassword={setPassword}
            onChangeCredential={setCredential}
            onChangeRemember={setRemember}
            onSubmit={submitLogin}
          />
        ) : (
          <>
            {connectedState?.phase === "pairing" && (
              <PairingScreen
                code={code}
                busy={busy}
                onChangeCode={setCode}
                onLogout={() => void execute({ type: "logout" })}
                onForget={() => void execute({ type: "forget" })}
                onPair={() =>
                  void execute({
                    type: "pair",
                    code: code.trim(),
                    remember: true,
                  })
                }
              />
            )}
            {view && (
              <KitchenBoardScreen
                view={view}
                busy={busy}
                credentialSaved={connectedState?.credentialSaved ?? false}
                onSync={() => void execute({ type: "status" })}
                onRecover={() => void execute({ type: "recover" })}
                onKitchenAction={(
                  id: string,
                  action: KitchenAction,
                  version: number,
                ) =>
                  void execute({
                    type: "kitchen",
                    id,
                    action,
                    expectedVersion: version,
                  })
                }
                onRetry={(operationId) =>
                  void execute({ type: "retry", operationId })
                }
                onRemove={(operationId) =>
                  void execute({ type: "remove", operationId })
                }
                onRemember={() => void execute({ type: "remember" })}
                onLogout={() => void execute({ type: "logout" })}
                onForget={() => void execute({ type: "forget" })}
              />
            )}
          </>
        )}
        <Text style={styles.footer}>Independent by design · KDSFAC</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#101915" },
  content: {
    width: "100%",
    maxWidth: 760,
    alignSelf: "center",
    gap: 20,
    padding: 22,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 11 },
  brandMark: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#607c3e",
    borderRadius: 12,
    backgroundColor: "#1d2b20",
  },
  brandMarkText: { color: "#b9ee6a", fontSize: 16, fontWeight: "800" },
  brandTitle: {
    color: "#f3f6f2",
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 1.5,
  },
  brandCaption: {
    marginTop: 3,
    color: "#8e9f93",
    fontSize: 8,
    letterSpacing: 1.6,
  },
  intro: { gap: 7, marginTop: 12 },
  eyebrow: {
    color: "#b9ee6a",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.3,
  },
  title: { color: "#f3f6f2", fontSize: 29, fontWeight: "700" },
  subtitle: { color: "#a8b8ac", fontSize: 13, lineHeight: 19 },
  error: {
    padding: 12,
    borderWidth: 1,
    borderColor: "#674540",
    borderRadius: 10,
    backgroundColor: "#2b1d1b",
    color: "#ffb6a8",
    fontSize: 13,
    lineHeight: 19,
  },
  footer: {
    paddingVertical: 8,
    color: "#728278",
    fontSize: 10,
    textAlign: "center",
  },
});

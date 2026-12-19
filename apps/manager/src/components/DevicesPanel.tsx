import { useEffect, useState } from "react";
import {
  deviceSchema,
  stationSchema,
  type Device,
  type Station,
} from "@kdsfac/contracts";
type Request = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;
const makeCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};
const localDateTimeValue = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
export function DevicesPanel({
  request,
  canWrite,
  stationRevision = 0,
}: {
  request: Request;
  canWrite: boolean;
  stationRevision?: number;
}) {
  const [devices, setDevices] = useState<Device[]>([]),
    [stations, setStations] = useState<Station[]>([]),
    [selected, setSelected] = useState(""),
    [stationIds, setStationIds] = useState<string[]>([]),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function load() {
    const [d, s] = await Promise.all([
      request("/devices"),
      request("/stations"),
    ]);
    setDevices(deviceSchema.array().parse(d));
    setStations(stationSchema.array().parse(s));
  }
  useEffect(() => {
    void load().catch((e) => setMessage(e.message));
  }, []);
  useEffect(() => {
    if (stationRevision > 0)
      void request("/stations")
        .then((value) => setStations(stationSchema.array().parse(value)))
        .catch((error) => setMessage(error.message));
  }, [stationRevision]);
  const [pairName, setPairName] = useState(""),
    [pairStations, setPairStations] = useState<string[]>([]),
    [pairCode, setPairCode] = useState(""),
    [expires, setExpires] = useState("");
  async function createPairing(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const code = makeCode();
      const result = (await request(
        "/devices/pairing-codes",
        {
          id: crypto.randomUUID(),
          name: pairName,
          stationIds: pairStations,
          code,
        },
        crypto.randomUUID(),
      )) as { expiresAt: string };
      setPairCode(code);
      setExpires(result.expiresAt);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const [activationName, setActivationName] = useState("Kitchen desktop"),
    [activationDeviceId, setActivationDeviceId] = useState(""),
    [activationStations, setActivationStations] = useState<string[]>([]),
    [activationExpiry, setActivationExpiry] = useState(
      localDateTimeValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
    ),
    [activationKey, setActivationKey] = useState(""),
    [activationExpires, setActivationExpires] = useState("");
  async function createActivation(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setActivationKey("");
    setActivationExpires("");
    const key = makeCode();
    try {
      const selectedDevice = devices.find(
        (device) => device.id === activationDeviceId,
      );
      if (activationDeviceId && !selectedDevice)
        throw new Error(
          "Refresh the device list before renewing this desktop.",
        );
      const result = (await request(
        "/devices/activation-keys",
        {
          name: activationName,
          stationIds: activationStations,
          expiresAt: new Date(activationExpiry).toISOString(),
          key,
          ...(selectedDevice
            ? {
                deviceId: selectedDevice.id,
                expectedVersion: selectedDevice.version,
              }
            : {}),
        },
        crypto.randomUUID(),
      )) as { id: string; expiresAt: string; deviceId: string | null };
      setActivationKey(key);
      setActivationExpires(result.expiresAt);
      setMessage(
        result.deviceId
          ? "Desktop renewed. Its previous activation key is now invalid; enter the new key on the desktop."
          : "Activation key created. Copy it to the KDS desktop now.",
      );
      void load().catch((error) => setMessage(error.message));
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function chooseActivationDevice(id: string) {
    setActivationDeviceId(id);
    const device = devices.find((candidate) => candidate.id === id);
    setActivationName(device?.name ?? "Kitchen desktop");
    setActivationStations(device?.stationIds ?? []);
    setActivationKey("");
    setActivationExpires("");
  }
  async function copyActivationKey() {
    try {
      await navigator.clipboard.writeText(activationKey);
      setMessage("Activation key copied. Keep it private.");
    } catch {
      setMessage("Clipboard unavailable; select and copy the activation key.");
    }
  }
  const current = devices.find((d) => d.id === selected);
  function choose(id: string) {
    setSelected(id);
    setStationIds(devices.find((d) => d.id === id)?.stationIds ?? []);
    setReason("");
    setMessage("");
  }
  async function update(action: "assign" | "revoke") {
    if (!current) return;
    setBusy(true);
    try {
      await request(
        `/devices/${current.id}/${action === "assign" ? "assignments" : "revoke"}`,
        {
          expectedVersion: current.version,
          ...(action === "assign" ? { stationIds } : { reason }),
        },
        crypto.randomUUID(),
        action === "assign" ? "PATCH" : "POST",
      );
      await load();
      setSelected("");
      setReason("");
      setMessage(
        action === "assign"
          ? "Station assignments saved. The display must reconnect."
          : "Display revoked. Its credential no longer grants access.",
      );
    } catch (e) {
      setMessage((e as Error).message);
      setSelected("");
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="devices-panel">
      <div className="section-heading">
        <h2>Registered KDS devices</h2>
        <button
          className="secondary"
          onClick={() => {
            setSelected("");
            void load().catch((e) => setMessage(e.message));
          }}
          disabled={busy}
        >
          Refresh devices
        </button>
      </div>
      <form className="pairing-form" onSubmit={(e) => void createActivation(e)}>
        <h3>Activate a KDS desktop</h3>
        <label>
          Existing desktop to renew (optional)
          <select
            value={activationDeviceId}
            onChange={(e) => chooseActivationDevice(e.target.value)}
            disabled={busy || !canWrite}
          >
            <option value="">New desktop</option>
            {devices
              .filter(
                (device) =>
                  !device.revokedAt &&
                  (device.printAgent || device.activationExpiresAt),
              )
              .map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                  {device.activationExpiresAt
                    ? ` · Expires ${new Date(device.activationExpiresAt).toLocaleDateString()}`
                    : ""}
                </option>
              ))}
          </select>
        </label>
        <label>
          Desktop name
          <input
            value={activationName}
            onChange={(e) => setActivationName(e.target.value)}
            maxLength={100}
            required
          />
        </label>
        <fieldset disabled={busy || !canWrite}>
          <legend>Desktop stations</legend>
          {stations.map((station) => (
            <label className="station-choice" key={station.id}>
              <input
                type="checkbox"
                checked={activationStations.includes(station.id)}
                onChange={(e) =>
                  setActivationStations((ids) =>
                    e.target.checked
                      ? [...ids, station.id]
                      : ids.filter((id) => id !== station.id),
                  )
                }
              />
              {station.name}
            </label>
          ))}
        </fieldset>
        <label>
          Activation expires
          <input
            type="datetime-local"
            min={localDateTimeValue(new Date())}
            value={activationExpiry}
            onChange={(e) => setActivationExpiry(e.target.value)}
            required
          />
        </label>
        <p className="muted">
          The desktop locks at this expiry. Renewing an existing desktop keeps
          its device identity and printer assignment, and invalidates its
          previous activation key.
        </p>
        <button
          disabled={
            busy ||
            !canWrite ||
            !activationStations.length ||
            !activationName.trim()
          }
        >
          {activationDeviceId
            ? "Renew desktop activation"
            : "Generate activation key"}
        </button>
        {activationKey && (
          <div className="notice">
            <p>
              Enter this key on the desktop before{" "}
              {new Date(activationExpires).toLocaleString()}. The key is
              assigned to this tenant, outlet and station selection.
            </p>
            <output
              aria-label="New desktop activation key"
              className="pairing-code"
            >
              {activationKey}
            </output>
            <button
              className="secondary"
              type="button"
              onClick={() => void copyActivationKey()}
            >
              Copy activation key
            </button>
          </div>
        )}
      </form>
      <form className="pairing-form" onSubmit={(e) => void createPairing(e)}>
        <h3>Pair a mobile KDS display</h3>
        <label>
          Display name
          <input
            value={pairName}
            onChange={(e) => setPairName(e.target.value)}
            maxLength={100}
            required
          />
        </label>
        <fieldset disabled={busy || !canWrite}>
          <legend> Mobile display stations</legend>
          {stations.map((s) => (
            <label className="station-choice" key={s.id}>
              <input
                type="checkbox"
                checked={pairStations.includes(s.id)}
                onChange={(e) =>
                  setPairStations((ids) =>
                    e.target.checked
                      ? [...ids, s.id]
                      : ids.filter((id) => id !== s.id),
                  )
                }
              />
              {s.name}
            </label>
          ))}
        </fieldset>
        <button disabled={busy || !canWrite || !pairStations.length}>
          Generate pairing code
        </button>
        {pairCode && (
          <div className="notice">
            <p>
              Enter this one-time code on the staff display before{" "}
              {new Date(expires).toLocaleTimeString()}. Keep it private.
            </p>
            <output
              aria-label="New display pairing code"
              className="pairing-code"
            >
              {pairCode}
            </output>
          </div>
        )}
      </form>
      {devices.length === 0 ? (
        <p className="muted">
          No devices enrolled yet. Create a desktop activation key or generate a
          mobile pairing code.
        </p>
      ) : (
        <>
          <label>
            Display
            <select
              aria-label="Display"
              value={selected}
              onChange={(e) => choose(e.target.value)}
              disabled={busy}
            >
              <option value="">Choose a display</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.revokedAt ? " · Revoked" : ""}
                  {d.activationExpiresAt
                    ? ` · Expires ${new Date(d.activationExpiresAt).toLocaleDateString()}`
                    : ""}
                </option>
              ))}
            </select>
          </label>
          {current &&
            (current.revokedAt ? (
              <p className="muted">
                This display is revoked. Enroll a new credential to restore
                access.
              </p>
            ) : (
              <div className="device-controls">
                {current.activationExpiresAt && (
                  <p className="muted">
                    Desktop activation expires{" "}
                    {new Date(current.activationExpiresAt).toLocaleString()}.
                  </p>
                )}
                <fieldset disabled={busy || !canWrite}>
                  <legend>Allowed stations</legend>
                  {stations.map((station) => (
                    <label className="station-choice" key={station.id}>
                      <input
                        type="checkbox"
                        checked={stationIds.includes(station.id)}
                        onChange={(e) =>
                          setStationIds((ids) =>
                            e.target.checked
                              ? [...ids, station.id]
                              : ids.filter((id) => id !== station.id),
                          )
                        }
                      />
                      {station.name}
                    </label>
                  ))}
                  <button
                    disabled={!stationIds.length || busy || !canWrite}
                    onClick={() => void update("assign")}
                  >
                    Save assignments
                  </button>
                </fieldset>
                <div>
                  <label>
                    Reason for revoking display
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={500}
                      placeholder="For example, display replaced"
                      disabled={busy}
                    />
                  </label>
                  <button
                    className="danger"
                    disabled={busy || !reason.trim() || !canWrite}
                    onClick={() => void update("revoke")}
                  >
                    Revoke display access
                  </button>
                </div>
              </div>
            ))}
        </>
      )}
      <p role="status" className="muted">
        {message}
      </p>
    </section>
  );
}

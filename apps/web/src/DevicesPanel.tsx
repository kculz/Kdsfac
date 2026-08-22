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
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const code = btoa(String.fromCharCode(...bytes))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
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
        <h2>Registered displays</h2>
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
      <form className="pairing-form" onSubmit={(e) => void createPairing(e)}>
        <h3>Pair a new display</h3>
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
          <legend>New display stations</legend>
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
          No displays enrolled yet. Generate a pairing code to register one.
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

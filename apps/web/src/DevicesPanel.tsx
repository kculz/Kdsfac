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
export function DevicesPanel({ request }: { request: Request }) {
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
      {devices.length === 0 ? (
        <p className="muted">
          No displays enrolled yet. Use the manager enrollment API to register a
          station display.
        </p>
      ) : (
        <>
          <label>
            Display
            <select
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
                <fieldset disabled={busy}>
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
                    disabled={!stationIds.length || busy}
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
                    disabled={busy || !reason.trim()}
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

import { useEffect, useState } from "react";
import {
  deviceSchema,
  kitchenTicketSchema,
  printerTransportSchema,
  stationPrinterSchema,
  stationSchema,
  type Device,
  type KitchenTicket,
  type Station,
  type StationPrinter,
} from "@kdsfac/contracts";

type Request = (
  path: string,
  body?: unknown,
  key?: string,
  method?: string,
) => Promise<unknown>;

export function StationPrintingPanel({
  request,
  canWrite,
}: {
  request: Request;
  canWrite: boolean;
}) {
  const [stations, setStations] = useState<Station[]>([]),
    [devices, setDevices] = useState<Device[]>([]),
    [printers, setPrinters] = useState<StationPrinter[]>([]),
    [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [stationId, setStationId] = useState(""),
    [agentDeviceId, setAgentDeviceId] = useState(""),
    [printerName, setPrinterName] = useState(""),
    [transport, setTransport] = useState<"network" | "usb" | "bluetooth">(
      "network",
    ),
    [enabled, setEnabled] = useState(true),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");

  async function load() {
    const [stationRows, deviceRows, printerRows, ticketRows] =
      await Promise.all([
        request("/stations"),
        request("/devices"),
        request("/station-printers"),
        request("/kitchen/tickets"),
      ]);
    setStations(stationSchema.array().parse(stationRows));
    setDevices(deviceSchema.array().parse(deviceRows));
    setPrinters(stationPrinterSchema.array().parse(printerRows));
    setTickets(kitchenTicketSchema.array().parse(ticketRows));
  }

  useEffect(() => {
    void load().catch((error) => setMessage(error.message));
    const timer = window.setInterval(() => {
      void request("/station-printers")
        .then((rows) => setPrinters(stationPrinterSchema.array().parse(rows)))
        .catch((error) => setMessage(error.message));
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const selectedPrinter = printers.find(
    (printer) => printer.stationId === stationId,
  );
  const availableDevices = devices.filter(
    (device) =>
      !device.revokedAt &&
      device.printAgent &&
      Boolean(stationId) &&
      device.stationIds.includes(stationId),
  );
  const uniqueTickets = [
    ...new Map(tickets.map((ticket) => [ticket.id, ticket])).values(),
  ];

  async function save(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await request(
        `/stations/${stationId}/printer`,
        {
          ...(selectedPrinter
            ? { expectedVersion: selectedPrinter.version }
            : {}),
          agentDeviceId,
          printerName: printerName.trim(),
          transport,
          enabled,
        },
        crypto.randomUUID(),
        "PUT",
      );
      await load();
      setMessage("Station printer saved");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function chooseStation(id: string) {
    const selected = printers.find((printer) => printer.stationId === id);
    setStationId(id);
    setAgentDeviceId(selected?.agentDeviceId ?? "");
    setPrinterName(selected?.printerName ?? "");
    setTransport(selected?.transport ?? "network");
    setEnabled(selected?.enabled ?? true);
  }

  async function reprint(ticketId: string) {
    setBusy(true);
    setMessage("");
    try {
      await request(
        `/kitchen/tickets/${ticketId}/reprint`,
        {},
        crypto.randomUUID(),
      );
      setMessage("Reprint queued; check the station printer status");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="printing-panel">
      <div className="section-heading">
        <h2>Station printers</h2>
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            void load().catch((error) => setMessage(error.message))
          }
        >
          Refresh
        </button>
      </div>
      <p className="muted">
        Select an enrolled desktop agent and an OS printer queue. Submitted
        orders print automatically; expired jobs are marked uncertain so they
        are not silently duplicated.
      </p>
      {!stations.length ? (
        <p className="muted">Create a preparation station first.</p>
      ) : (
        <form onSubmit={(event) => void save(event)}>
          <label>
            Preparation station
            <select
              value={stationId}
              onChange={(event) => chooseStation(event.target.value)}
              required
              disabled={busy}
            >
              <option value="">Choose station</option>
              {stations.map((station) => (
                <option key={station.id} value={station.id}>
                  {station.name}
                </option>
              ))}
            </select>
          </label>
          {stationId && (
            <>
              <label>
                Enrolled print agent
                <select
                  value={agentDeviceId}
                  onChange={(event) => setAgentDeviceId(event.target.value)}
                  required
                  disabled={busy}
                >
                  <option value="">Choose a registered agent</option>
                  {availableDevices.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.name}
                    </option>
                  ))}
                </select>
              </label>
              {!availableDevices.length && (
                <p className="muted">
                  Run the KDS desktop app on an enrolled display assigned to
                  this station to register a print agent, then refresh this
                  panel.
                </p>
              )}
              <label>
                OS printer queue name
                <input
                  value={printerName}
                  onChange={(event) => setPrinterName(event.target.value)}
                  maxLength={200}
                  placeholder="Use the exact name shown by the operating system"
                  required
                  disabled={busy}
                />
              </label>
              <label>
                Connection
                <select
                  value={transport}
                  onChange={(event) =>
                    setTransport(
                      printerTransportSchema.parse(event.target.value),
                    )
                  }
                  disabled={busy}
                >
                  <option value="network">Network / LAN</option>
                  <option value="usb">USB</option>
                  <option value="bluetooth">Bluetooth</option>
                </select>
              </label>
              <label className="station-choice">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)}
                  disabled={busy}
                />
                Enable automatic printing for this station
              </label>
              <button
                disabled={
                  busy || !canWrite || !agentDeviceId || !printerName.trim()
                }
              >
                {selectedPrinter
                  ? "Update station printer"
                  : "Configure printer"}
              </button>
              {selectedPrinter && (
                <p className="muted">
                  {selectedPrinter.enabled ? "Enabled" : "Disabled"} ·{" "}
                  {selectedPrinter.agentDeviceName} ·{" "}
                  {selectedPrinter.lastJobStatus ?? "No print jobs"}
                  {selectedPrinter.lastFailure
                    ? ` · ${selectedPrinter.lastFailure}`
                    : ""}
                </p>
              )}
            </>
          )}
        </form>
      )}
      {uniqueTickets.length > 0 && (
        <div className="reprint-list">
          <h3>Recent kitchen tickets</h3>
          {uniqueTickets.slice(-20).map((ticket) => (
            <div className="reprint-row" key={ticket.id}>
              <span>
                Order {ticket.orderId.slice(0, 8)} · station{" "}
                {ticket.stationId.slice(0, 8)}
              </span>
              <button
                className="secondary"
                disabled={busy || !canWrite}
                onClick={() => void reprint(ticket.id)}
              >
                Reprint ticket
              </button>
            </div>
          ))}
        </div>
      )}
      <p role="status" className="muted">
        {message}
      </p>
    </section>
  );
}

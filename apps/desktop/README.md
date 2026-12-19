# KDSFAC desktop kitchen

The first P1-D increment is a runnable Electron 45.2.3 kitchen client with a bundled local renderer, a SQLite journal and an isolated main-process command bridge. It uses manager-issued activation, kitchen permissions, versioned push and scoped snapshots. It does not load the development web console.

## Run

From the workspace root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @kdsfac/desktop exec install-electron
# Start/migrate the API separately, then:
KDSFAC_API_URL=http://127.0.0.1:4000 pnpm dev:desktop
```

Remote API origins require HTTPS. HTTP is accepted only on loopback for development. The launcher clears an inherited `ELECTRON_RUN_AS_NODE` flag so editor/coding-host environments start the actual application. `KDSFAC_KIOSK=1` enables Electron kiosk mode. `KDSFAC_DATA_DIR` selects an existing absolute data directory; otherwise Electron's application-data location is used.

First, a manager generates an activation key in the KDS backoffice, selecting this desktop's station assignments and an expiry. Enter the key on the desktop; it resolves the tenant and outlet automatically. Then sign in with a kitchen-enabled staff account using only email and password. The activation key is stored as the device credential in protected OS storage, and the desktop locks when its configured expiry passes. The API also rejects the device after expiry, so changing the local clock does not restore online access.

## Storage and recovery

SQLite journals live under `journals/` in application data, with filenames derived from tenant/outlet/actor/device scope. WAL/FULL durability, immutable operation IDs, sequence allocation and atomic snapshot/ack transactions retain work across process restarts. Queue and conflict behavior uses the same `DurableSession` as the browser, backed by the native adapter. SQLite is accessed only in the main process; the renderer receives no SQL, filesystem, token or generic network API.

Activation credentials and their tenant/outlet/expiry metadata are stored only as `safeStorage` ciphertext in `display.enc`, using Electron's asynchronous encryption API. No plaintext fallback is enabled; unsupported/insecure key providers are rejected. Access/refresh tokens remain memory-only. Forgetting a saved activation does not delete the scoped journal or revoke its server identity; managers can revoke it from the backoffice.

The local screen opens without the API. Reopening a user session and replaying retained commands currently require fresh online authentication with the same activated device key. Fully offline user/session restoration and bounded offline authorization are still P1-D work; this increment does not claim unattended offline operation after restart.

## Station printing

When signed in with an enrolled display assigned to a configured station, the desktop claims one queued print job during its regular status refresh. It renders the ticket locally and sends it to the configured OS printer queue with Electron's silent print API. Install and test the printer through the operating system first; supported connections are whichever network/LAN, USB or Bluetooth queues the local OS driver exposes. The API does not open a connection to outlet-local printers.

The desktop registers itself as a print agent after signing in on an enrolled display with station assignments. The manager configures one active printer per station in the web backoffice using the exact OS queue name and a registered agent assigned to that station. Jobs are created transactionally with submitted kitchen tickets; managers can request explicit reprints from the recent tickets list. The local kitchen screen and manager panel show the latest printer status. If the agent lease expires or the print result cannot be confirmed, the job is marked **uncertain** and is not automatically sent again. Check the physical printer before reprinting. Real printer hardware and operating-system queue behavior remain a manual acceptance gate.

## Verify

```sh
# Use an isolated disposable PostgreSQL database ending in _test:
TEST_DATABASE_URL=postgres://user:password@localhost:5432/kdsfac_test pnpm test:desktop
```

The runtime check launches the real Electron binary with temporary application data and an isolated database schema. It verifies the isolated bridge, escaped server text, real preparation, a disconnected queued bump, native process restart with the API unavailable, unchanged SQLite retention, replay once, recall and logout cleanup. It does not access the OS key store: protected-storage failure/serialization is covered with injected-provider unit tests, while real OS key-store approval remains a manual gate.

Not yet accepted: signed installers/notarization, Windows/Linux runtime certification, real OS key-store behavior across signed upgrades, Expo/Android client, two physical displays, bounded offline identity and the eight-hour outage exercise. See the root milestone checklist and ADR 021.

# ADR 021: native desktop journal and process boundary

Status: accepted for the first P1-D desktop increment; installed-client acceptance remains open.

## Decision

Pin Electron 45.2.3 and esbuild 0.27.3. Build separate main/preload/renderer bundles and local HTML/CSS. Keep desktop and web client implementations separate (ADR 008), while reusing contracts, the authenticated API client and durable synchronization orchestration. The desktop boundary now participates in workspace build/typecheck.

The main process owns authentication, the selected API origin, pairing, synchronization, SQLite and protected device credentials. A sandboxed/context-isolated renderer has a narrow validated IPC bridge: sign-in, pairing, kitchen actions, queue review, status/recovery, secure credential save and sign-out/forget. Sender identity is restricted to the top-level bundled document. No generic SQL, filesystem, shell, URL-loading or HTTP bridge is exposed. Renderer navigation, new windows, webviews and permission requests are denied.

A privileged custom scheme serves an explicit local asset map with a restrictive CSP. Renderer network access is disabled; API requests originate in the main process. Remote APIs require HTTPS, with HTTP loopback allowed for development. The credential vault binds its saved identity to API origin/tenant/outlet.

`@kdsfac/client-data/sqlite` is a Node-only export, outside the browser entry point. It implements the durable store using the pinned runtime's built-in SQLite, WAL, FULL synchronous writes, scope binding and serialized transactions. Read operations share the scheduling queue so they cannot observe an incomplete local transaction. Operation IDs and client sequence are unique; receipt rows cascade with acknowledgment. Snapshot/cursor and success acknowledgment commit together. The browser adapter remains IndexedDB.

Opt-in device credential persistence uses asynchronous Electron `safeStorage`; plaintext/insecure key-store fallbacks are rejected. Pairing requires storage consent and a successful availability check before contacting the API. A save failure is explicit and can be retried while the credential remains in main-process memory. User access/refresh tokens are not persisted. A manually supplied device credential can remain memory-only.

## Compatibility and scope

This is a runnable workspace application, not a signed installer or certified kiosk deployment. The host screen and SQLite journal survive API loss and process restart, but reopening the staff session requires online authentication. A bounded offline authorization/session design is required before an operator can restart and continue work fully offline. No cached snapshot grants new server rights.

The native runtime check uses an isolated PostgreSQL schema and temporary application data. It verifies bundled UI, IPC isolation, real kitchen actions, disk-journal retention during an offline process restart, exactly-once replay, recall and logout. Injected-provider unit tests cover protected storage without silently approving OS dialogs or claiming actual key-store compatibility.

Code signing/notarization and stable OS identity matter for protected storage across upgrades. Real key-store behavior, Linux provider compatibility, Windows runtime validation, Android/Expo setup, two physical displays and the eight-hour outage exercise remain explicit P1-D gates. An attached Android V2_PRO was detected during development; no mobile app was installed by this increment. The local Xcode installation has command-line tools only.

## Sources

- [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security)
- [Electron safeStorage and OS provider limitations](https://www.electronjs.org/docs/latest/api/safe-storage)
- [Electron custom protocol API](https://www.electronjs.org/docs/latest/api/protocol)
- [Electron ESM/preload constraints](https://www.electronjs.org/docs/latest/tutorial/esm)
- [Node SQLite API](https://nodejs.org/api/sqlite.html)

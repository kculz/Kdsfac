import {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  safeStorage,
  session,
} from "electron";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { desktopRequest } from "./protocol.js";
import { DesktopController, apiOrigin } from "./controller.js";
import { DeviceVault } from "./vault.js";
import { printKitchenTicket } from "./printer.js";

app.setName("KDSFAC");
if (process.env.KDSFAC_DATA_DIR)
  app.setPath("userData", process.env.KDSFAC_DATA_DIR);
protocol.registerSchemesAsPrivileged([
  {
    scheme: "kdsfac",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  void app
    .whenReady()
    .then(async () => {
      const root = dirname(fileURLToPath(import.meta.url));
      const origin = apiOrigin(
        process.env.KDSFAC_API_URL ?? "http://127.0.0.1:4000",
      );
      const vault = new DeviceVault(
        join(app.getPath("userData"), "display.enc"),
        {
          available: async () => {
            if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
            return (
              process.platform !== "linux" ||
              !["basic_text", "unknown"].includes(
                safeStorage.getSelectedStorageBackend(),
              )
            );
          },
          encrypt: (value) => safeStorage.encryptStringAsync(value),
          decrypt: (value) => safeStorage.decryptStringAsync(value),
        },
      );
      const controller = new DesktopController(
        origin,
        app.getPath("userData"),
        vault,
        { print: printKitchenTicket },
        fetch,
      );
      const csp =
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'";
      const assets: Record<string, { file: string; type: string }> = {
        "/index.html": { file: "index.html", type: "text/html" },
        "/renderer.js": { file: "renderer.js", type: "text/javascript" },
        "/style.css": { file: "style.css", type: "text/css" },
      };
      protocol.handle("kdsfac", async (request) => {
        const url = new URL(request.url),
          asset = url.hostname === "app" ? assets[url.pathname] : undefined;
        if (!asset) return new Response("Unavailable", { status: 404 });
        return new Response(
          new Uint8Array(await readFile(join(root, asset.file))),
          {
            headers: {
              "Content-Type": asset.type,
              "Content-Security-Policy": csp,
              "X-Content-Type-Options": "nosniff",
            },
          },
        );
      });
      session.defaultSession.setPermissionRequestHandler(
        (_contents, _permission, callback) => callback(false),
      );
      session.defaultSession.setPermissionCheckHandler(() => false);
      const window = new BrowserWindow({
        width: 1440,
        height: 1000,
        kiosk: process.env.KDSFAC_KIOSK === "1",
        show: process.env.KDSFAC_TEST_MODE !== "1",
        webPreferences: {
          preload: join(root, "preload.cjs"),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webviewTag: false,
          devTools: false,
        },
      });
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (event) => event.preventDefault());
      window.webContents.on("will-attach-webview", (event) =>
        event.preventDefault(),
      );
      // One in-flight main-process command keeps login/logout and journal scope ordered.
      let flight: Promise<unknown> = Promise.resolve();
      ipcMain.handle("kdsfac:command", (event, value: unknown) => {
        if (
          event.senderFrame !== window.webContents.mainFrame ||
          event.senderFrame.url !== "kdsfac://app/index.html"
        )
          throw new Error("Untrusted IPC sender");
        const work = flight.then(async () => {
          const input = desktopRequest.safeParse(value);
          if (!input.success)
            return { ok: false, message: "Invalid desktop command" };
          try {
            return { ok: true, state: await controller.execute(input.data) };
          } catch (error) {
            return {
              ok: false,
              message:
                error instanceof Error
                  ? error.message
                  : "Desktop operation failed",
            };
          }
        });
        flight = work.catch(() => {});
        return work;
      });
      app.on("before-quit", () => controller.close());
      app.on("window-all-closed", () => app.quit());
      await window.loadURL("kdsfac://app/index.html");
    })
    .catch((error) => {
      console.error("Desktop startup failed:", error);
      app.exit(1);
    });
}

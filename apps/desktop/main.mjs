// Wire to a pinned Electron runtime during P1 packaging.
import { app, BrowserWindow } from "electron";
await app.whenReady();
const window = new BrowserWindow({
  width: 1440,
  height: 900,
  kiosk: true,
  webPreferences: {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
  },
});
window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
window.webContents.on("will-navigate", (event) => event.preventDefault());
await window.loadURL("http://localhost:5173");
app.on("window-all-closed", () => app.quit());

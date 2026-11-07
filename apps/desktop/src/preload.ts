import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "./protocol.js";
const bridge: DesktopBridge = {
  invoke: (request) => ipcRenderer.invoke("kdsfac:command", request),
};
contextBridge.exposeInMainWorld("kdsfac", bridge);

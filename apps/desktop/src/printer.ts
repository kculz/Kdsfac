import { BrowserWindow } from "electron";
import type { PrintJob } from "@kdsfac/contracts";
import { renderKitchenTicket } from "@kdsfac/printer-core";

export async function printKitchenTicket(job: PrintJob) {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  try {
    await window.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(renderKitchenTicket(job))}`,
    );
    const printers = await window.webContents.getPrintersAsync();
    if (!printers.some((printer) => printer.name === job.printerName))
      throw new Error(
        `Configured OS printer queue "${job.printerName}" is unavailable`,
      );
    await new Promise<void>((resolve, reject) => {
      window.webContents.print(
        {
          silent: true,
          deviceName: job.printerName,
          printBackground: true,
        },
        (success, failureReason) => {
          if (success) resolve();
          else reject(new Error(failureReason || "OS printing failed"));
        },
      );
    });
  } finally {
    if (!window.isDestroyed()) window.destroy();
  }
}

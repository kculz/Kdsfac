import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import type { IdentityService } from "../modules/identity/index.js";
export function attachRealtime(
  server: HttpServer,
  identity: IdentityService,
  origin: string | string[],
) {
  const io = new Server(server, { cors: { origin } });
  io.use(async (socket, next) => {
    try {
      const p = await identity.authenticate(
        String(socket.handshake.auth.token ?? ""),
        socket.handshake.auth.deviceToken,
      );
      socket.data.principal = p;
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });
  io.on("connection", (socket) => {
    const p = socket.data.principal;
    void socket.join(`${p.tenantId}:${p.outletId}`);
    if (p.deviceId)
      void socket.join(`device:${p.tenantId}:${p.outletId}:${p.deviceId}`);
    const expires = setTimeout(() => socket.disconnect(true), 60000);
    socket.on("disconnect", () => clearTimeout(expires));
  });
  return io;
}

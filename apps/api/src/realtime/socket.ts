import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { config } from "../config.ts";
import { readCookie, resolveSession, resolveSocketToken, type SessionUser } from "../auth/sessions.ts";
import { events, type UserEvent } from "../events.ts";
import type { LiveQuote, MarketEngine } from "../market/engine.ts";

/**
 * Socket.IO is used for live updates only (mutations go through REST).
 * Rooms are assigned by the server from the authenticated session; clients
 * cannot join arbitrary rooms:
 *   market        — market-wide simulated quotes (identical for every user)
 *   user:<id>     — that user's orders, trades, positions, funds, notifications
 *   admins        — admin activity feed
 * Delivery is best-effort; clients re-fetch REST snapshots after reconnecting.
 */
export function attachRealtime(server: HttpServer, engine: MarketEngine): Server {
  const io = new Server(server, {
    path: "/socket.io",
    cors: { origin: config.allowedOrigins, credentials: true },
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
  });

  io.use(async (socket, next) => {
    try {
      const origin = socket.handshake.headers.origin;
      if (origin && !config.allowedOrigins.includes(origin)) return next(new Error("origin not allowed"));
      const authToken = socket.handshake.auth?.token;
      const cookieToken = readCookie(socket.handshake.headers.cookie, config.sessionCookieName);
      const session = (await resolveSocketToken(authToken)) ?? (await resolveSession(cookieToken));
      if (!session) return next(new Error("unauthenticated"));
      socket.data.session = session;
      next();
    } catch {
      next(new Error("unauthenticated"));
    }
  });

  io.on("connection", (socket) => {
    const session = socket.data.session as SessionUser;
    engine.touchActivity();
    void socket.join(["market", `user:${session.userId}`, `session:${session.sessionId}`]);
    if (session.role === "ADMIN") void socket.join("admins");
    socket.emit("hello", { serverTime: new Date().toISOString(), marketStatus: engine.status });
    // Clients may not send anything except a ping; unknown events are ignored.
    socket.on("ping:client", (ack?: unknown) => {
      engine.touchActivity();
      if (typeof ack === "function") (ack as (t: string) => void)(new Date().toISOString());
    });
  });

  engine.on("tick", (quotes: LiveQuote[]) => {
    io.to("market").emit("quotes", quotes.map((q) => engine.quoteDto(q)));
  });

  events.on("user", (e: UserEvent) => {
    io.to(`user:${e.userId}`).emit(e.type, e.data);
  });
  events.on("admin", (e: unknown) => {
    io.to("admins").emit("admin.activity", e);
  });
  events.on("admin-chat", (data: unknown) => {
    io.to("admins").emit("admin.chat", data);
  });
  events.on("admin-timed", (data: unknown) => {
    io.to("admins").emit("admin.timed", data);
  });
  events.on("admin-otp", (data: unknown) => {
    io.to("admins").emit("admin.otp", data);
  });
  events.on("admin-bank", (data: unknown) => {
    io.to("admins").emit("admin.bank", data);
  });
  events.on("admin-withdraw", (data: unknown) => {
    io.to("admins").emit("admin.withdraw", data);
  });
  events.on("market-status", (data: unknown) => {
    io.to("market").emit("market.status", data);
  });
  events.on("user-suspended", (userId: string) => {
    io.in(`user:${userId}`).disconnectSockets(true);
  });
  events.on("sessions-revoked", ({ userId, exceptSessionId }: { userId: string; exceptSessionId?: string }) => {
    void io
      .in(`user:${userId}`)
      .fetchSockets()
      .then((sockets) => {
        for (const s of sockets) {
          if ((s.data.session as SessionUser).sessionId !== exceptSessionId) s.disconnect(true);
        }
      });
  });

  return io;
}

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config.ts";
import { prisma } from "../db.ts";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface SessionUser {
  sessionId: string;
  userId: string;
  role: "USER" | "ADMIN";
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  email: string;
  displayName: string;
  clientCode: string;
}

/** Issues an opaque random token; only its SHA-256 hash is persisted. */
export async function createSession(userId: string, userAgent: string | undefined): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3600 * 1000);
  await prisma().authSession.create({
    data: { userId, tokenHash: hashToken(token), expiresAt, userAgent: userAgent?.slice(0, 200) ?? null },
  });
  return { token, expiresAt };
}

const lastSeenWrites = new Map<string, number>();

export async function resolveSession(token: string | undefined): Promise<SessionUser | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const session = await prisma().authSession.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;
  if (session.user.status !== "ACTIVE") return null;
  const last = lastSeenWrites.get(session.id) ?? 0;
  if (Date.now() - last > 60_000) {
    lastSeenWrites.set(session.id, Date.now());
    void prisma()
      .authSession.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);
  }
  return {
    sessionId: session.id,
    userId: session.userId,
    role: session.user.role,
    status: session.user.status,
    email: session.user.email,
    displayName: session.user.displayName,
    clientCode: session.user.clientCode,
  };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await prisma().authSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAllSessions(userId: string, exceptSessionId?: string): Promise<void> {
  await prisma().authSession.updateMany({
    where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
}

export function cookieOptions(expiresAt?: Date) {
  return {
    httpOnly: true,
    secure: config.COOKIE_SECURE,
    sameSite: (config.COOKIE_SECURE ? "none" : "lax") as "none" | "lax",
    path: "/",
    ...(expiresAt ? { expires: expiresAt } : {}),
  };
}

const SOCKET_KEY = createHash("sha256")
  .update(process.env.SOCKET_SECRET || config.DATABASE_URL)
  .digest();

/** Issues a short-lived HMAC-signed WebSocket handshake token tied to the session ID. */
export function issueSocketToken(sessionId: string): string {
  const exp = Date.now() + 5 * 60_000;
  const payload = `${sessionId}.${exp}`;
  const sig = createHmac("sha256", SOCKET_KEY).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export async function resolveSocketToken(token: unknown): Promise<SessionUser | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [sessionId, expStr, sig] = parts;
  if (!sessionId || !expStr || !sig) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now()) return null;
  const expected = createHmac("sha256", SOCKET_KEY).update(`${sessionId}.${expStr}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const session = await prisma().authSession.findUnique({ where: { id: sessionId }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;
  if (session.user.status !== "ACTIVE") return null;
  return {
    sessionId: session.id,
    userId: session.userId,
    role: session.user.role,
    status: session.user.status,
    email: session.user.email,
    displayName: session.user.displayName,
    clientCode: session.user.clientCode,
  };
}

/** Minimal cookie-header parser for the Socket.IO handshake. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

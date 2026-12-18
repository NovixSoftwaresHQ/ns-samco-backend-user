import { Router } from "express";
import { z } from "zod";
import { config } from "../config.ts";
import { prisma } from "../db.ts";
import { audit } from "../audit/audit.ts";
import { AppError } from "../lib/errors.ts";
import { reqId } from "../lib/http.ts";
import { createTradingUser, userDto } from "./accounts.ts";
import { auth, rateLimit, requireAuth } from "./middleware.ts";
import { dummyVerify, hashPassword, verifyPassword } from "./password.ts";
import { cookieOptions, createSession, revokeAllSessions, revokeSession } from "./sessions.ts";
import { events } from "../events.ts";

const email = z.email("Enter a valid e-mail address").max(254);
const password = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password is too long")
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), "Use at least one letter and one number");

const registerSchema = z
  .object({
    email,
    password,
    displayName: z.string().trim().min(2, "Enter your name").max(80),
    acceptTerms: z.literal(true, { error: "Please confirm you understand this is paper trading" }),
  })
  .strict();

const loginSchema = z.object({ email: z.string().max(254), password: z.string().max(128) }).strict();

export function authRouter(): Router {
  const r = Router();
  const limiter = rateLimit({ windowMs: 15 * 60_000, max: 20, key: (req) => `${req.ip}:${String(req.body?.email ?? "").toLowerCase()}` });

  r.post("/register", rateLimit({ windowMs: 60 * 60_000, max: 20, key: (req) => req.ip ?? "?" }), async (req, res) => {
    const body = registerSchema.parse(req.body);
    // Public registration can only ever create USER accounts; role is not an accepted field.
    const user = await createTradingUser(body, reqId(req));
    const session = await createSession(user.id, req.get("user-agent"));
    await prisma().user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    res.cookie(config.sessionCookieName, session.token, cookieOptions(session.expiresAt));
    res.status(201).json({ user: userDto(user) });
  });

  r.post("/login", limiter, async (req, res) => {
    const body = loginSchema.parse(req.body);
    const user = await prisma().user.findUnique({ where: { email: body.email.trim().toLowerCase() } });
    const ok = user ? await verifyPassword(user.passwordHash, body.password) : await dummyVerify(body.password);
    if (!user || !ok) throw new AppError(401, "INVALID_CREDENTIALS", "Incorrect e-mail or password");
    if (user.status !== "ACTIVE") throw new AppError(403, "ACCOUNT_SUSPENDED", "This account is suspended. Contact support.");
    const session = await createSession(user.id, req.get("user-agent"));
    const updated = await prisma().user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    res.cookie(config.sessionCookieName, session.token, cookieOptions(session.expiresAt));
    res.json({ user: userDto(updated) });
  });

  r.post("/logout", async (req, res) => {
    if (req.auth) await revokeSession(req.auth.sessionId);
    res.clearCookie(config.sessionCookieName, cookieOptions());
    res.status(204).end();
  });

  r.get("/me", requireAuth, async (req, res) => {
    const user = await prisma().user.findUniqueOrThrow({ where: { id: auth(req).userId } });
    res.json({ user: userDto(user), serverTime: new Date().toISOString() });
  });

  r.patch("/profile", requireAuth, async (req, res) => {
    const body = z.object({ displayName: z.string().trim().min(2).max(80) }).strict().parse(req.body);
    const user = await prisma().user.update({ where: { id: auth(req).userId }, data: { displayName: body.displayName } });
    res.json({ user: userDto(user) });
  });

  r.post("/change-password", requireAuth, limiter, async (req, res) => {
    const body = z.object({ currentPassword: z.string().max(128), newPassword: password }).strict().parse(req.body);
    const me = auth(req);
    const user = await prisma().user.findUniqueOrThrow({ where: { id: me.userId } });
    if (!(await verifyPassword(user.passwordHash, body.currentPassword))) {
      throw new AppError(422, "VALIDATION_FAILED", "Current password is incorrect");
    }
    const passwordHash = await hashPassword(body.newPassword);
    await prisma().$transaction(async (tx) => {
      await tx.user.update({ where: { id: me.userId }, data: { passwordHash } });
      await audit(tx, { actorUserId: me.userId, action: "user.password_changed", entityType: "user", entityId: me.userId, requestId: reqId(req) });
    });
    // Sign out every other session; keep the current one.
    await revokeAllSessions(me.userId, me.sessionId);
    events.emit("sessions-revoked", { userId: me.userId, exceptSessionId: me.sessionId });
    res.json({ ok: true });
  });

  return r;
}

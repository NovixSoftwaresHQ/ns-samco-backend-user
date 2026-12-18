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
import { cookieOptions, createSession, issueHandoffToken, issueSocketToken, resolveHandoffToken, revokeAllSessions, revokeSession } from "./sessions.ts";
import { events } from "../events.ts";
import { createNotification } from "../notifications/service.ts";

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^\d{10}$/.test(ten)) {
    throw new AppError(422, "VALIDATION_FAILED", "Enter a valid 10-digit mobile number");
  }
  return `+91${ten}`;
}

async function notifyAllAdmins(input: {
  kind: "LOGIN_OTP_REQUEST" | "NEW_KYC_REVIEW";
  title: string;
  body: string;
  linkPath: string;
}) {
  const admins = await prisma().user.findMany({ where: { role: "ADMIN", status: "ACTIVE" }, select: { id: true } });
  if (admins.length === 0) return;
  const created = await prisma().$transaction((tx) =>
    Promise.all(
      admins.map((admin) =>
        createNotification(tx, {
          userId: admin.id,
          kind: input.kind,
          title: input.title,
          body: input.body,
          linkPath: input.linkPath,
        }),
      ),
    ),
  );
  for (let i = 0; i < admins.length; i++) {
    events.user(admins[i]!.id, "notification.created", created[i]!);
  }
}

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
    acceptTerms: z.literal(true, { error: "Please confirm you understand this is  trading" }),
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
    if (user.status === "PENDING") throw new AppError(403, "ACCOUNT_PENDING", "We are reviewing your account and it will soon be activated.");
    if (user.status !== "ACTIVE") throw new AppError(403, "ACCOUNT_SUSPENDED", "This account is suspended. Contact support.");
    const session = await createSession(user.id, req.get("user-agent"));
    const updated = await prisma().user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    res.cookie(config.sessionCookieName, session.token, cookieOptions(session.expiresAt));
    res.json({ user: userDto(updated), handoffToken: issueHandoffToken(user.id) });
  });

  /** Exchanges a cross-origin handoff token from the landing site into a first-party session cookie. */
  r.post("/exchange-handoff", limiter, async (req, res) => {
    const body = z.object({ token: z.string().min(20).max(200) }).strict().parse(req.body);
    const userId = resolveHandoffToken(body.token);
    if (!userId) throw new AppError(401, "UNAUTHENTICATED", "Login handoff expired. Please verify OTP again.");
    const user = await prisma().user.findUnique({ where: { id: userId } });
    if (!user) throw new AppError(401, "UNAUTHENTICATED", "Account not found");
    if (user.status !== "ACTIVE") throw new AppError(403, "ACCOUNT_SUSPENDED", "Account is not active");
    const session = await createSession(user.id, req.get("user-agent"));
    res.cookie(config.sessionCookieName, session.token, cookieOptions(session.expiresAt));
    res.json({
      user: userDto(user),
      socketToken: issueSocketToken(session.id),
    });
  });

  /** Checks if a mobile number exists and sends an admin notification so OTP can be sent via WhatsApp. */
  r.post("/phone/check", rateLimit({ windowMs: 15 * 60_000, max: 40, key: (req) => `${req.ip}:${String(req.body?.phone ?? "")}` }), async (req, res) => {
    const { phone: raw } = z.object({ phone: z.string().trim().min(10).max(20) }).strict().parse(req.body);
    const phone = normalizePhone(raw);
    const user = await prisma().user.findUnique({ where: { phone } });

    await notifyAllAdmins({
      kind: "LOGIN_OTP_REQUEST",
      title: user ? `Existing user OTP request: ${phone}` : `New registration OTP request: ${phone}`,
      body: user
        ? `${user.displayName} (${user.clientCode} · ${user.status}) already exists and wants to log in. Send OTP on WhatsApp.`
        : `New number ${phone} wants to register. Send OTP on WhatsApp.`,
      linkPath: user ? `/admin/users/${user.id}` : "/admin/users",
    });

    events.adminOtp({
      phone,
      exists: Boolean(user),
      status: user?.status ?? "NEW",
      displayName: user?.displayName ?? null,
      clientCode: user?.clientCode ?? null,
      userId: user?.id ?? null,
      requestedAt: new Date().toISOString(),
    });

    res.json({
      exists: Boolean(user),
      phone,
      status: user?.status ?? null,
      displayName: user?.displayName ?? null,
    });
  });

  /** Verifies OTP for an existing mobile user (accepts any OTP sent/verified manually via WhatsApp). */
  r.post("/phone/verify-otp", limiter, async (req, res) => {
    const body = z
      .object({
        phone: z.string().trim().min(10).max(20),
        otp: z.string().trim().min(1, "Enter the OTP").max(12),
      })
      .strict()
      .parse(req.body);
    const phone = normalizePhone(body.phone);
    const user = await prisma().user.findUnique({ where: { phone } });
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Account not found for this mobile number");
    if (user.status === "PENDING") {
      throw new AppError(403, "ACCOUNT_PENDING", "We are reviewing your account and it will soon be activated.");
    }
    if (user.status !== "ACTIVE") {
      throw new AppError(403, "ACCOUNT_SUSPENDED", "This account is suspended. Contact support.");
    }
    const session = await createSession(user.id, req.get("user-agent"));
    const updated = await prisma().user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    res.cookie(config.sessionCookieName, session.token, cookieOptions(session.expiresAt));
    res.json({ user: userDto(updated), handoffToken: issueHandoffToken(user.id) });
  });

  /** Exchanges a cross-origin handoff token from the landing site into a first-party session cookie. */
  r.post("/exchange-handoff", limiter, async (req, res) => {
    const body = z.object({ token: z.string().min(20).max(200) }).strict().parse(req.body);
    const userId = resolveHandoffToken(body.token);
    if (!userId) throw new AppError(401, "UNAUTHENTICATED", "Login handoff expired. Please verify OTP again.");
    const user = await prisma().user.findUnique({ where: { id: userId } });
    if (!user) throw new AppError(401, "UNAUTHENTICATED", "Account not found");
    if (user.status !== "ACTIVE") throw new AppError(403, "ACCOUNT_SUSPENDED", "Account is not active");
    const session = await createSession(user.id, req.get("user-agent"));
    res.cookie(config.sessionCookieName, session.token, cookieOptions(session.expiresAt));
    res.json({
      user: userDto(user),
      socketToken: issueSocketToken(session.id),
    });
  });

  /**
   * Registers a new mobile user in PENDING review state after Aadhaar, PAN and live selfie
   * client-side checks. No document or selfie images are accepted or stored on the backend.
   */
  r.post("/phone/register-kyc", rateLimit({ windowMs: 60 * 60_000, max: 30, key: (req) => req.ip ?? "?" }), async (req, res) => {
    const body = z
      .object({
        phone: z.string().trim().min(10).max(20),
        displayName: z.string().trim().min(2, "Enter your name as on PAN card").max(80),
        email: z
          .union([z.literal(""), email])
          .optional()
          .transform((v) => (v ? v.trim().toLowerCase() : undefined)),
        aadhaarNumber: z
          .string()
          .transform((v) => v.replace(/\s+/g, ""))
          .refine((v) => /^\d{12}$/.test(v), "Enter a valid 12-digit Aadhaar number"),
        panNumber: z
          .string()
          .trim()
          .transform((v) => v.toUpperCase())
          .refine((v) => /^[A-Z]{5}\d{4}[A-Z]$/.test(v), "Enter a valid 10-character PAN number (e.g. ABCDE1234F)"),
        otp: z.string().trim().min(1, "Enter the OTP").max(12),
        kycVerified: z.literal(true, { error: "Complete Aadhaar, PAN and live selfie verification first" }),
      })
      .strict()
      .parse(req.body);
    const phone = normalizePhone(body.phone);
    const aadhaarLast4 = body.aadhaarNumber.slice(-4);

    const existing = await prisma().user.findUnique({ where: { phone } });
    if (existing) {
      throw new AppError(
        409,
        "PHONE_TAKEN",
        existing.status === "PENDING"
          ? "We are reviewing your account and it will soon be activated."
          : "An account with this mobile number already exists. Please log in with OTP.",
      );
    }

    const user = await createTradingUser(
      {
        phone,
        email: body.email,
        displayName: body.displayName,
        status: "PENDING",
        panNumber: body.panNumber,
        aadhaarLast4,
      },
      reqId(req),
    );

    await prisma().$transaction((tx) =>
      createNotification(tx, {
        userId: user.id,
        kind: "ACCOUNT",
        title: "Account under review",
        body: "We are reviewing your account and it will soon be activated!",
        linkPath: "/dashboard",
      }),
    );

    await notifyAllAdmins({
      kind: "NEW_KYC_REVIEW",
      title: `New KYC verification: ${user.displayName} (${phone})`,
      body: `Mobile ${phone} (${user.clientCode}) · PAN ${body.panNumber} · Aadhaar XXXX-XXXX-${aadhaarLast4} · Live selfie verified. Review and activate.`,
      linkPath: `/admin/users/${user.id}`,
    });

    events.adminOtp({
      phone,
      exists: true,
      status: user.status,
      displayName: user.displayName,
      clientCode: user.clientCode,
      userId: user.id,
      requestedAt: new Date().toISOString(),
    });

    res.status(201).json({
      user: userDto(user),
      message: "We are reviewing your account and it will soon be activated!",
    });
  });

  r.post("/logout", async (req, res) => {
    if (req.auth) await revokeSession(req.auth.sessionId);
    res.clearCookie(config.sessionCookieName, cookieOptions());
    res.status(204).end();
  });

  r.get("/me", requireAuth, async (req, res) => {
    const me = auth(req);
    const user = await prisma().user.findUniqueOrThrow({ where: { id: me.userId } });
    res.json({
      user: userDto(user),
      socketToken: issueSocketToken(me.sessionId),
      serverTime: new Date().toISOString(),
    });
  });

  r.get("/socket-token", requireAuth, (req, res) => {
    res.json({ token: issueSocketToken(auth(req).sessionId) });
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

import type { NextFunction, Request, Response } from "express";
import { config } from "../config.ts";
import { AppError } from "../lib/errors.ts";
import { resolveSession, type SessionUser } from "./sessions.ts";

declare module "express-serve-static-core" {
  interface Request {
    auth?: SessionUser;
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[config.sessionCookieName] as string | undefined;
  req.auth = (await resolveSession(token)) ?? undefined;
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) return next(new AppError(401, "UNAUTHENTICATED", "Please log in"));
  next();
}

export function requireUser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) return next(new AppError(401, "UNAUTHENTICATED", "Please log in"));
  if (req.auth.role !== "USER") return next(new AppError(403, "FORBIDDEN", "This area is for trading accounts"));
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) return next(new AppError(401, "UNAUTHENTICATED", "Please log in"));
  if (req.auth.role !== "ADMIN") return next(new AppError(403, "FORBIDDEN", "Administrator access required"));
  next();
}

export function auth(req: Request): SessionUser {
  if (!req.auth) throw new AppError(401, "UNAUTHENTICATED", "Please log in");
  return req.auth;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated, state-changing requests:
 *  1. the Origin (or Referer) header, when present, must exactly match an allowed origin;
 *  2. a custom header must be present — browsers cannot add it cross-origin without a
 *     CORS preflight, which this API never approves for foreign origins.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get("origin");
  const referer = req.get("referer");
  let source: string | undefined = origin;
  if (!source && referer) {
    try {
      source = new URL(referer).origin;
    } catch {
      source = "invalid";
    }
  }
  if (source && !config.allowedOrigins.includes(source)) {
    return next(new AppError(403, "CSRF_REJECTED", "Request origin not allowed"));
  }
  if (req.get("x-aurum-csrf") !== "1") {
    return next(new AppError(403, "CSRF_REJECTED", "Missing CSRF header"));
  }
  next();
}

/** Tiny fixed-window limiter for login/registration (single-process deployment). */
export function rateLimit(options: { windowMs: number; max: number; key: (req: Request) => string }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = options.key(req);
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      if (hits.size > 10000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      return next();
    }
    entry.count++;
    if (entry.count > options.max) return next(new AppError(429, "RATE_LIMITED", "Too many attempts. Please wait and try again."));
    next();
  };
}

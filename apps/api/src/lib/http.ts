import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { z, ZodError } from "zod";
import { AppError } from "./errors.ts";

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  return schema.parse(value);
}

export function requestId(req: Request, res: Response, next: NextFunction): void {
  const id = randomUUID();
  (req as Request & { id: string }).id = id;
  res.setHeader("x-request-id", id);
  next();
}

export function reqId(req: Request): string {
  return (req as Request & { id?: string }).id ?? "unknown";
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const id = reqId(req);
  if (err instanceof ZodError) {
    res.status(422).json({
      error: {
        code: "VALIDATION_FAILED",
        message: err.issues[0]?.message ?? "Invalid request",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        requestId: id,
      },
    });
    return;
  }
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId: id } });
    return;
  }
  const prismaCode = (err as { code?: string })?.code;
  if (prismaCode === "P2002") {
    res.status(409).json({ error: { code: "CONFLICT", message: "Duplicate request", requestId: id } });
    return;
  }
  if ((err as { type?: string })?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "VALIDATION_FAILED", message: "Malformed JSON body", requestId: id } });
    return;
  }
  if ((err as { type?: string })?.type === "entity.too.large") {
    res.status(413).json({ error: { code: "VALIDATION_FAILED", message: "Request body too large", requestId: id } });
    return;
  }
  console.error(`[${id}] unhandled error`, err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong", requestId: id } });
}

/** Opaque cursor pagination helpers (cursor = ISO timestamp + id). */
export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString("base64url");
}

export function decodeCursor(cursor: string | undefined): { at: Date; id: string } | undefined {
  if (!cursor) return undefined;
  try {
    const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    const at = new Date(iso ?? "");
    if (!id || Number.isNaN(at.getTime())) return undefined;
    return { at, id };
  } catch {
    return undefined;
  }
}

export const limitSchema = z.coerce.number().int().min(1).max(200).default(50);

import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";

loadEnv({ path: resolve(import.meta.dirname, "../../../.env"), quiet: true });

const boolish = z
  .enum(["true", "false", "1", "0"])
  .default("false")
  .transform((v) => v === "true" || v === "1");

const webOriginsSchema = z
  .string()
  .default("http://localhost:3000")
  .transform((val) =>
    val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine((arr) => arr.length > 0 && arr.every((s) => z.url().safeParse(s).success), {
    message: "WEB_ORIGIN must contain one or more valid URLs (comma-separated)",
  })
  .transform((arr) => arr.map((s) => new URL(s).origin));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: webOriginsSchema,
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 90).default(168),
  COOKIE_SECURE: boolish,
  MARKET_TICK_MS: z.coerce.number().int().min(200).max(60000).default(1000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Print only the field names and issues, never the values (they may contain secrets).
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  process.exit(1);
}

const devOrigins =
  parsed.data.NODE_ENV === "production"
    ? []
    : ["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5173", "http://127.0.0.1:5173"];

export const config = {
  ...parsed.data,
  WEB_ORIGIN: parsed.data.WEB_ORIGIN[0]!,
  allowedOrigins: Array.from(new Set([...parsed.data.WEB_ORIGIN, ...devOrigins])),
  sessionCookieName: "aurum_session",
};

export type AppConfig = typeof config;

/**
 * Provisions the first administrator from environment input:
 *   ADMIN_EMAIL, ADMIN_PASSWORD (min 12 chars), ADMIN_NAME (optional)
 * Re-running with an existing admin e-mail rotates that admin's password and
 * revokes their sessions. There is no HTTP endpoint that can create an admin.
 */
import { z } from "zod";
import { upsertAdmin } from "../auth/accounts.ts";
import { closeDb, prisma } from "../db.ts";
import { ensureCatalog } from "./catalog-sync.ts";

const input = z
  .object({
    ADMIN_EMAIL: z.email("ADMIN_EMAIL must be a valid e-mail"),
    ADMIN_PASSWORD: z
      .string()
      .min(12, "ADMIN_PASSWORD must be at least 12 characters")
      .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), "ADMIN_PASSWORD needs letters and numbers"),
    ADMIN_NAME: z.string().trim().min(2).max(80).default("Platform Admin"),
  })
  .safeParse({
    ADMIN_EMAIL: process.env.ADMIN_EMAIL || undefined,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || undefined,
    ADMIN_NAME: process.env.ADMIN_NAME || undefined,
  });

async function main() {
  if (!input.success) {
    console.error("Cannot bootstrap admin:");
    for (const i of input.error.issues) console.error(`  ${String(i.path[0])}: ${i.message}`);
    console.error("Set ADMIN_EMAIL and ADMIN_PASSWORD in .env (or the environment) and run again.");
    process.exitCode = 1;
    return;
  }
  await ensureCatalog(prisma());
  const { user, created } = await upsertAdmin({
    email: input.data.ADMIN_EMAIL,
    password: input.data.ADMIN_PASSWORD,
    displayName: input.data.ADMIN_NAME,
  });
  console.log(created ? `Administrator created: ${user.email}` : `Administrator password updated: ${user.email}`);
}

main()
  .catch((err) => {
    console.error((err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => closeDb());

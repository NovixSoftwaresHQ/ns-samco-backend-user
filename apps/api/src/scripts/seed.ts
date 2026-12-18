/**
 * Development seed: instrument catalogue, platform settings and (optionally) a
 * demo trading account. The demo password is generated randomly and printed
 * once; nothing here ships fixed credentials.
 *   npm run db:seed                 -> catalogue + settings
 *   npm run db:seed -- --demo-user  -> also creates demo@aurum.local
 */
import { randomBytes } from "node:crypto";
import { createTradingUser } from "../auth/accounts.ts";
import { config } from "../config.ts";
import { closeDb, prisma } from "../db.ts";
import { ensureCatalog } from "./catalog-sync.ts";

async function main() {
  if (config.NODE_ENV === "production") throw new Error("Refusing to run the development seed in production");
  await ensureCatalog(prisma());
  console.log("Instrument catalogue and platform settings are in place.");
  if (process.argv.includes("--demo-user")) {
    const email = "demo@aurum.local";
    const existing = await prisma().user.findUnique({ where: { email } });
    if (existing) {
      console.log(`Demo user ${email} already exists (password unchanged).`);
    } else {
      const password = `Demo-${randomBytes(6).toString("base64url")}9`;
      await createTradingUser({ email, password, displayName: "Demo Trader" });
      console.log(`Demo trading account created:\n  e-mail:   ${email}\n  password: ${password}\n(Shown once — store it somewhere safe.)`);
    }
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());

import { config } from "./config.ts";
import { closeDb, prisma } from "./db.ts";
import { ensureCatalog } from "./scripts/catalog-sync.ts";
import { startRuntime } from "./server.ts";

async function main() {
  await ensureCatalog(prisma());
  const runtime = await startRuntime();
  console.log(`Aurum API listening on http://localhost:${config.API_PORT} (market: ${runtime.engine.status}, simulated data)`);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, shutting down`);
    await runtime.stop().catch(() => undefined);
    await closeDb();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch(async (err) => {
  console.error("Failed to start API", err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});

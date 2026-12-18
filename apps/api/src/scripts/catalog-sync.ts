import type { Db } from "../db.ts";
import { CATALOG, DEFAULT_STARTING_CAPITAL } from "../market/catalog.ts";

/**
 * Idempotently inserts the instrument catalogue and the platform settings row.
 * Existing instruments are left untouched so admin changes (halts, margins) persist.
 */
export async function ensureCatalog(db: Db): Promise<void> {
  await db.platformSettings.upsert({
    where: { id: 1 },
    create: { id: 1, startingCapital: DEFAULT_STARTING_CAPITAL, marketStatus: "OPEN" },
    update: {},
  });
  for (const [index, entry] of CATALOG.entries()) {
    await db.instrument.upsert({
      where: { symbol: entry.symbol },
      create: {
        ...entry,
        tradable: entry.segment !== "INDEX",
        sortOrder: index,
      },
      update: {},
    });
  }
}

/**
 * Creates the application and test databases named in DATABASE_URL and
 * TEST_DATABASE_URL if they do not exist (connects to the server's `postgres` DB).
 */
import pg from "pg";
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";

loadEnv({ path: resolve(import.meta.dirname, "../../../../.env"), quiet: true });

async function ensure(urlString: string | undefined, label: string) {
  if (!urlString) return;
  const url = new URL(urlString);
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error(`${label}: unsupported database name`);
  url.pathname = "/postgres";
  url.search = "";
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (exists.rowCount) console.log(`${label}: database "${dbName}" already exists`);
    else {
      await client.query(`CREATE DATABASE "${dbName}"`);
      console.log(`${label}: created database "${dbName}"`);
    }
  } finally {
    await client.end();
  }
}

await ensure(process.env.DATABASE_URL, "app");
await ensure(process.env.TEST_DATABASE_URL, "test");

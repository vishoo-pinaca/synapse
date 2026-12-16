// Applies SQL files in ../migrations in order, once each. Runs as the database owner.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { connection, required } from "./index.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const client = new pg.Client(connection(required("DATABASE_OWNER_URL")));
await client.connect();
await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
  if (done.has(file)) continue;
  console.log(`applying ${file}`);
  await client.query("BEGIN");
  await client.query(await readFile(path.join(dir, file), "utf8"));
  await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
  await client.query("COMMIT");
}
// Keep the restricted app role's password in sync with the environment.
const appPassword = required("APP_DB_PASSWORD").replace(/'/g, "''");
await client.query(`ALTER ROLE ftm_app WITH LOGIN PASSWORD '${appPassword}'`);
await client.end();
console.log("migrations complete");

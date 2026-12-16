// Creates (or updates) a workspace and its people from a JSON file.
// Usage: DATABASE_OWNER_URL=... node dist/seed.js path/to/seed.json
// Safe to re-run: matches the workspace by name and people by name.
import { readFile } from "node:fs/promises";
import pg from "pg";
import { connection, required } from "./index.js";

interface SeedPerson {
  name: string;
  email?: string;
  slack_name?: string;
  whatsapp_number?: string;
  preferred_channel?: "slack" | "whatsapp" | "email" | "none";
  is_me?: boolean;
  muted?: boolean;
}
interface Seed {
  workspace: { name: string; timezone: string; digest_hour: number; auto_assign: boolean };
  owner_email: string;
  people: SeedPerson[];
}

const file = process.argv[2];
if (!file) throw new Error("Usage: node dist/seed.js <seed.json>");
const seed: Seed = JSON.parse(await readFile(file, "utf8"));

const db = new pg.Client(connection(required("DATABASE_OWNER_URL")));
await db.connect();
await db.query("BEGIN");
const w = seed.workspace;
let { rows } = await db.query("SELECT id FROM workspaces WHERE name = $1", [w.name]);
const workspaceId: string = rows[0]?.id ??
  (await db.query("INSERT INTO workspaces (name, timezone, digest_hour, auto_assign) VALUES ($1,$2,$3,$4) RETURNING id",
    [w.name, w.timezone, w.digest_hour, w.auto_assign])).rows[0].id;
await db.query("UPDATE workspaces SET timezone=$2, digest_hour=$3, auto_assign=$4 WHERE id=$1",
  [workspaceId, w.timezone, w.digest_hour, w.auto_assign]);

// The owner role bypasses row-level security only if it owns the tables, so scope explicitly.
await db.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);

({ rows } = await db.query(
  "INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id",
  [seed.owner_email],
));
await db.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING",
  [workspaceId, rows[0].id]);

for (const p of seed.people) {
  const existing = await db.query("SELECT id FROM people WHERE workspace_id = $1 AND name = $2", [workspaceId, p.name]);
  const vals = [p.email ?? null, p.slack_name ?? null, p.whatsapp_number ?? null, p.preferred_channel ?? "none",
    p.is_me ?? false, p.muted ?? false];
  if (existing.rows[0]) {
    await db.query(
      "UPDATE people SET email=$2, slack_user_id=COALESCE(slack_user_id,$3), whatsapp_number=$4, preferred_channel=$5, is_me=$6, muted=$7 WHERE id=$1",
      [existing.rows[0].id, ...vals]);
  } else {
    await db.query(
      "INSERT INTO people (workspace_id, name, email, slack_user_id, whatsapp_number, preferred_channel, is_me, muted) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [workspaceId, p.name, ...vals]);
  }
}
await db.query("COMMIT");
await db.end();
console.log(`seeded workspace ${w.name} (${workspaceId}) with ${seed.people.length} people`);

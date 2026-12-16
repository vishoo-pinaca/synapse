// Command line for the server owner, run inside the migrate container:
//
//   docker compose run --rm migrate node dist/admin.js invite you@company.com --admin
//   docker compose run --rm migrate node dist/admin.js reset you@company.com
//   docker compose run --rm migrate node dist/admin.js list
//
// Prints a one-time link. Use it for the very first admin, or if every admin is locked out.
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { connection, required } from "./index.js";

const [cmd, emailArg, ...flags] = process.argv.slice(2);
const email = (emailArg ?? "").trim().toLowerCase();
const base = required("PUBLIC_URL").replace(/\/$/, "");
const client = new pg.Client(connection(required("DATABASE_OWNER_URL")));
await client.connect();

async function token(kind: "invite" | "reset", userId: string | null, admin: boolean, hours: number): Promise<string> {
  const t = randomBytes(32).toString("base64url");
  await client.query(`UPDATE auth_tokens SET used_at = now() WHERE kind = $1 AND lower(email) = $2 AND used_at IS NULL`, [kind, email]);
  await client.query(
    `INSERT INTO auth_tokens (kind, token_hash, email, make_admin, user_id, expires_at) VALUES ($1, $2, $3, $4, $5, now() + $6::numeric * interval '1 hour')`,
    [kind, createHash("sha256").update(t).digest("hex"), email, admin, userId, hours],
  );
  return t;
}

try {
  if (cmd === "invite" && email.includes("@")) {
    const t = await token("invite", null, flags.includes("--admin"), 72);
    console.log(`Invite for ${email}${flags.includes("--admin") ? " (admin)" : ""}, valid 3 days, works once:\n${base}/invite#${t}`);
  } else if (cmd === "reset" && email.includes("@")) {
    const u = (await client.query(`SELECT id FROM users WHERE email = $1`, [email])).rows[0];
    if (!u) throw new Error(`No account for ${email}`);
    await client.query(`UPDATE users SET disabled_at = NULL WHERE id = $1`, [u.id]);
    const t = await token("reset", u.id, false, 24);
    console.log(`Password reset for ${email}, valid 24 hours, works once:\n${base}/reset#${t}`);
  } else if (cmd === "list") {
    for (const u of (await client.query(`SELECT email, name, is_admin, disabled_at, last_login_at FROM users ORDER BY email`)).rows) {
      console.log(`${u.email}\t${u.name ?? ""}\t${u.is_admin ? "admin" : ""}\t${u.disabled_at ? "disabled" : "active"}\t${u.last_login_at?.toISOString() ?? "never"}`);
    }
  } else {
    console.log("Usage: node dist/admin.js invite <email> [--admin] | reset <email> | list");
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await client.end();
}

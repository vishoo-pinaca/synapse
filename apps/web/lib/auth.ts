import { headers } from "next/headers";
import { pool, withUser, withWorkspace } from "@ftm/db";
import { sessionCookie } from "./session";

/** The caller's IP as Caddy passes it on (the first X-Forwarded-For hop). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "local").trim().slice(0, 64);
}

/** The user's private space: the one they own, created on first sign-in. */
export async function ensureOwnWorkspace(userId: string, name: string, email: string): Promise<string> {
  const existing = await withUser(userId, async (db) =>
    (await db.query(`SELECT workspace_id FROM memberships WHERE user_id = $1 AND role = 'owner' ORDER BY workspace_id LIMIT 1`, [userId])).rows[0]?.workspace_id as string | undefined,
  );
  if (existing) return existing;
  const ws = (await pool().query(`INSERT INTO workspaces (name) VALUES ($1) RETURNING id`, [name])).rows[0].id as string;
  await withWorkspace(ws, async (db) => {
    await db.query(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [ws, userId]);
    await db.query(`INSERT INTO people (workspace_id, name, email, preferred_channel, is_me, muted) VALUES ($1, $2, $3, 'email', true, false)`, [ws, name, email]);
  });
  return ws;
}

export async function signedInResponse(userId: string, workspaceId: string, body: unknown = { ok: true }) {
  const { rows } = await pool().query(`UPDATE users SET last_login_at = now() WHERE id = $1 RETURNING session_version`, [userId]);
  const res = Response.json(body);
  const c = sessionCookie({ userId, workspaceId, sv: rows[0].session_version });
  res.headers.append("set-cookie", `${c.name}=${c.value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${c.maxAge}${c.secure ? "; Secure" : ""}`);
  return res;
}

export const publicUrl = () => (process.env.PUBLIC_URL ?? "").replace(/\/$/, "");

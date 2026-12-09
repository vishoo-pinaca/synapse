import { readJson } from "../../../../lib/api";
import { pool, withUser } from "@ftm/db";
import { audit, createAuthToken, sendSystemEmail } from "@ftm/integrations";
import { asAdmin } from "../../../../lib/admin";
import { publicUrl } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Everyone with an account, and invites not used yet. Never their tasks or messages.
export async function GET() {
  return asAdmin(async () => {
    const users = (await pool().query(
      `SELECT id, name, email, is_admin, disabled_at IS NOT NULL AS disabled, password_hash IS NOT NULL AS active, last_login_at, created_at
         FROM users ORDER BY disabled_at IS NOT NULL, lower(coalesce(name, email))`,
    )).rows;
    const invites = (await pool().query(
      `SELECT id, email, name, make_admin, expires_at, created_at FROM auth_tokens
        WHERE kind = 'invite' AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
    )).rows;
    return Response.json({ users, invites });
  });
}

const ACTIONS = ["disable", "enable", "reset_link", "make_admin", "remove_admin", "sign_out", "delete"];

export async function POST(req: Request) {
  const b = await readJson(req).catch(() => ({}));
  return asAdmin(async (s) => {
    if (typeof b.id !== "string" || !ACTIONS.includes(b.action)) return Response.json({ error: "id and action are required" }, { status: 400 });
    const u = (await pool().query(`SELECT id, name, email, is_admin, disabled_at FROM users WHERE id = $1`, [b.id])).rows[0];
    if (!u) return Response.json({ error: "Not found" }, { status: 404 });
    const self = u.id === s.userId;
    if (self && ["disable", "remove_admin", "delete"].includes(b.action)) return Response.json({ error: "You cannot do that to your own account" }, { status: 400 });
    const admins = (await pool().query(`SELECT count(*)::int AS n FROM users WHERE is_admin AND disabled_at IS NULL`)).rows[0].n;
    if (u.is_admin && admins <= 1 && ["disable", "remove_admin", "delete"].includes(b.action)) {
      return Response.json({ error: "Keep at least one admin" }, { status: 400 });
    }
    let result: Record<string, unknown> = { ok: true };
    switch (b.action) {
      case "disable": // signs them out at once; their data stays
        await pool().query(`UPDATE users SET disabled_at = now(), session_version = session_version + 1 WHERE id = $1`, [u.id]);
        break;
      case "enable":
        await pool().query(`UPDATE users SET disabled_at = NULL WHERE id = $1`, [u.id]);
        break;
      case "sign_out":
        await pool().query(`UPDATE users SET session_version = session_version + 1 WHERE id = $1`, [u.id]);
        break;
      case "make_admin":
      case "remove_admin":
        await pool().query(`UPDATE users SET is_admin = $2, session_version = session_version + 1 WHERE id = $1`, [u.id, b.action === "make_admin"]);
        break;
      case "reset_link": {
        const token = await createAuthToken({ kind: "reset", email: u.email, userId: u.id, createdBy: s.userId, hours: 24 });
        const link = `${publicUrl()}/reset#${token}`;
        let sent = false;
        try {
          sent = await sendSystemEmail(u.email, "Set a new Synapse password", `Hi ${u.name ?? ""},\n\nUse this link within 24 hours to set a new password:\n${link}\n\nSynapse`);
        } catch (err) {
          console.error("reset email failed:", err instanceof Error ? err.message : err);
        }
        result = { ok: true, link, sent };
        break;
      }
      case "delete": {
        // Removes the person and everything in their private space. Needs their email typed to confirm.
        if (b.confirm !== u.email) return Response.json({ error: "Type their email to confirm" }, { status: 400 });
        const owned = await withUser(u.id, async (db) =>
          (await db.query(`SELECT workspace_id FROM memberships WHERE user_id = $1 AND role = 'owner'`, [u.id])).rows.map((r) => r.workspace_id as string),
        );
        for (const ws of owned) await pool().query(`DELETE FROM workspaces WHERE id = $1`, [ws]);
        await pool().query(`DELETE FROM users WHERE id = $1`, [u.id]);
        break;
      }
    }
    await audit(s.userId, b.action, u.email);
    return Response.json(result);
  });
}

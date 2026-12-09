import { readJson } from "../../../../lib/api";
import { pool } from "@ftm/db";
import { audit, createAuthToken, normaliseEmail, sendSystemEmail, validEmail } from "@ftm/integrations";
import { asAdmin } from "../../../../lib/admin";
import { publicUrl } from "../../../../lib/auth";

// Invite someone: a one-time link valid for 3 days, emailed if a sending account is set up.
export async function POST(req: Request) {
  const b = await readJson(req).catch(() => ({}));
  return asAdmin(async (s) => {
    const email = normaliseEmail(b.email);
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 80) : "";
    if (!validEmail(email)) return Response.json({ error: "Enter a valid email" }, { status: 400 });
    const u = (await pool().query(`SELECT password_hash, disabled_at FROM users WHERE email = $1`, [email])).rows[0];
    if (u?.password_hash && !u.disabled_at) return Response.json({ error: "This person already has an account" }, { status: 409 });
    const token = await createAuthToken({ kind: "invite", email, name: name || null, makeAdmin: b.admin === true, createdBy: s.userId, hours: 72 });
    const link = `${publicUrl()}/invite#${token}`;
    let sent = false;
    try {
      sent = await sendSystemEmail(email, `${s.name ?? "Your team"} invited you to Synapse`,
        `Hi${name ? ` ${name}` : ""},\n\n${s.name ?? s.email} invited you to Synapse, where your tasks from email, Slack and WhatsApp come together in one private list.\n\nSet your password here (the link works for 3 days, once):\n${link}\n\nSynapse`);
    } catch (err) {
      console.error("invite email failed:", err instanceof Error ? err.message : err);
    }
    await audit(s.userId, b.admin === true ? "invited_admin" : "invited", email);
    return Response.json({ ok: true, link, sent });
  });
}

// Cancel an invite that has not been used.
export async function DELETE(req: Request) {
  const b = await readJson(req).catch(() => ({}));
  return asAdmin(async (s) => {
    const { rows } = await pool().query(`UPDATE auth_tokens SET used_at = now() WHERE id = $1 AND kind = 'invite' AND used_at IS NULL RETURNING email`, [b.id]);
    if (!rows[0]) return Response.json({ error: "Not found" }, { status: 404 });
    await audit(s.userId, "revoked_invite", rows[0].email);
    return Response.json({ ok: true });
  });
}

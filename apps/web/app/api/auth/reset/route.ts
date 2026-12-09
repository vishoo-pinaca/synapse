import { readJson } from "../../../../lib/api";
import { pool } from "@ftm/db";
import { hashPassword, passwordProblem, peekAuthToken, useAuthToken } from "@ftm/integrations";
import { ensureOwnWorkspace, signedInResponse } from "../../../../lib/auth";

// Is this reset link still good? (The page asks before showing the form.)
export async function GET(req: Request) {
  const t = await peekAuthToken(new URL(req.url).searchParams.get("token"), "reset");
  return t ? Response.json({ ok: true, email: t.email }) : Response.json({ error: "This link has expired or was already used" }, { status: 410 });
}

// Choose a new password. Signs out every other session.
export async function POST(req: Request) {
  const b = await readJson(req).catch(() => ({}));
  const t = await peekAuthToken(b.token, "reset");
  if (!t || !t.user_id) return Response.json({ error: "This link has expired or was already used" }, { status: 410 });
  const problem = passwordProblem(b.password, t.email);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  if (!(await useAuthToken(t.id))) return Response.json({ error: "This link has expired or was already used" }, { status: 410 });
  const u = (await pool().query(
    `UPDATE users SET password_hash = $2, session_version = session_version + 1 WHERE id = $1 AND disabled_at IS NULL RETURNING id, name, email`,
    [t.user_id, await hashPassword(b.password)],
  )).rows[0];
  if (!u) return Response.json({ error: "This account is not active" }, { status: 403 });
  await pool().query(`UPDATE auth_tokens SET used_at = now() WHERE kind = 'reset' AND user_id = $1 AND used_at IS NULL`, [u.id]);
  return signedInResponse(u.id, await ensureOwnWorkspace(u.id, u.name ?? u.email, u.email));
}

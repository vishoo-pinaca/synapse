import { readJson } from "../../../../lib/api";
import { pool } from "@ftm/db";
import { audit, hashPassword, passwordProblem, peekAuthToken, useAuthToken } from "@ftm/integrations";
import { ensureOwnWorkspace, signedInResponse } from "../../../../lib/auth";

export async function GET(req: Request) {
  const t = await peekAuthToken(new URL(req.url).searchParams.get("token"), "invite");
  return t ? Response.json({ ok: true, email: t.email, name: t.name }) : Response.json({ error: "This invite has expired or was already used. Ask for a new one." }, { status: 410 });
}

// Accept an invite: set your name and password, and get your own private space.
export async function POST(req: Request) {
  const b = await readJson(req).catch(() => ({}));
  const t = await peekAuthToken(b.token, "invite");
  if (!t) return Response.json({ error: "This invite has expired or was already used. Ask for a new one." }, { status: 410 });
  const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : t.name;
  if (!name) return Response.json({ error: "Enter your name" }, { status: 400 });
  const problem = passwordProblem(b.password, t.email);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  const existing = (await pool().query(`SELECT id, password_hash FROM users WHERE email = $1`, [t.email])).rows[0];
  if (existing?.password_hash) return Response.json({ error: "This email already has an account. Sign in, or reset your password." }, { status: 409 });
  if (!(await useAuthToken(t.id))) return Response.json({ error: "This invite has expired or was already used. Ask for a new one." }, { status: 410 });
  const hash = await hashPassword(b.password);
  const u = (await pool().query(
    `INSERT INTO users (email, name, password_hash, is_admin) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, name = COALESCE(users.name, EXCLUDED.name),
       is_admin = users.is_admin OR EXCLUDED.is_admin, disabled_at = NULL, session_version = users.session_version + 1
     RETURNING id, name, email`,
    [t.email, name, hash, t.make_admin],
  )).rows[0];
  await audit(u.id, "accepted_invite", t.email);
  return signedInResponse(u.id, await ensureOwnWorkspace(u.id, u.name ?? name, u.email));
}

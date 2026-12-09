import { readJson } from "../../../../lib/api";
import { pool } from "@ftm/db";
import { normaliseEmail, recordAttempt, tooManyAttempts, verifyPassword } from "@ftm/integrations";
import { clientIp, ensureOwnWorkspace, signedInResponse } from "../../../../lib/auth";

const WRONG = "Email or password is wrong";

// Email and password sign-in. Failures are limited per account and per network,
// and the answer never says whether an account exists.
export async function POST(req: Request) {
  const b = await readJson(req).catch(() => ({}));
  const email = normaliseEmail(b.email);
  const password = typeof b.password === "string" ? b.password : "";
  const ip = await clientIp();
  const keys = [`email:${email}`, `ip:${ip}`];
  if ((await tooManyAttempts(keys[0], 8, 15)) || (await tooManyAttempts(keys[1], 30, 15))) {
    return Response.json({ error: "Too many tries. Wait 15 minutes, or reset your password." }, { status: 429 });
  }
  if (!email || !password || password.length > 200) return Response.json({ error: WRONG }, { status: 401 });
  const u = (await pool().query(`SELECT id, name, email, password_hash, disabled_at FROM users WHERE email = $1`, [email])).rows[0];
  const ok = await verifyPassword(password, u?.password_hash ?? null);
  if (!ok || !u || u.disabled_at) {
    await recordAttempt(keys, false);
    return Response.json({ error: WRONG }, { status: 401 });
  }
  await recordAttempt(keys, true);
  const ws = await ensureOwnWorkspace(u.id, u.name ?? email, email);
  return signedInResponse(u.id, ws);
}

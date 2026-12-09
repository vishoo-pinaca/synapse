import { readJson } from "../../../../lib/api";
import { pool } from "@ftm/db";
import { createAuthToken, normaliseEmail, recordAttempt, sendSystemEmail, tooManyAttempts, validEmail } from "@ftm/integrations";
import { clientIp, publicUrl } from "../../../../lib/auth";

const SAME = { ok: true, message: "If that email has an account, a reset link is on its way. It works for 30 minutes." };

// Self-service password reset. Always the same answer, so it cannot be used
// to find out who has an account.
export async function POST(req: Request) {
  const b = await readJson(req).catch(() => ({}));
  const email = normaliseEmail(b.email);
  const ip = await clientIp();
  if ((await tooManyAttempts(`forgot:${email}`, 3, 60, true)) || (await tooManyAttempts(`forgot-ip:${ip}`, 10, 60, true))) {
    return Response.json({ error: "Too many requests. Try again in an hour." }, { status: 429 });
  }
  await recordAttempt([`forgot:${email}`, `forgot-ip:${ip}`], true);
  if (!validEmail(email)) return Response.json(SAME);
  const u = (await pool().query(`SELECT id, name FROM users WHERE email = $1 AND disabled_at IS NULL AND password_hash IS NOT NULL`, [email])).rows[0];
  if (u) {
    const token = await createAuthToken({ kind: "reset", email, userId: u.id, hours: 0.5 });
    const link = `${publicUrl()}/reset#${token}`;
    try {
      await sendSystemEmail(email, "Reset your Synapse password",
        `Hi ${u.name ?? ""},\n\nSomeone (hopefully you) asked to reset your Synapse password. Open this link within 30 minutes to choose a new one:\n\n${link}\n\nIf it was not you, ignore this email: your password stays the same.\n\nSynapse`);
    } catch (err) {
      console.error("reset email failed:", err instanceof Error ? err.message : err);
    }
  }
  return Response.json(SAME);
}

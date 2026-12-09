// Passwords, one-time links (invites and resets), sign-in rate limits, admin audit.
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { pool } from "@ftm/db";

const N = 2 ** 15, R = 8, P = 1, LEN = 64;
const MAXMEM = 128 * N * R * 2;

function scrypt(pw: string, salt: Buffer, len: number, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(pw.normalize("NFKC"), salt, len, { N: n, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** scrypt with a random salt, stored as "scrypt$N$r$p$salt$hash". */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, LEN, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

const DUMMY = `scrypt$${N}$${R}$${P}$${Buffer.alloc(16).toString("base64")}$${Buffer.alloc(LEN).toString("base64")}`;

/** Constant-time check. Pass null for an unknown user: the same work is done, so timing reveals nothing. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [algo, n, r, p, salt, hash] = (stored ?? DUMMY).split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const got = await scrypt(password, Buffer.from(salt, "base64"), expected.length, Number(n), Number(r), Number(p));
  return timingSafeEqual(expected, got) && stored !== null;
}

/** Why a password is not good enough, or null. Long beats complicated. */
export function passwordProblem(password: unknown, email?: string): string | null {
  if (typeof password !== "string" || !password) return "Enter a password";
  if (password.length < 10) return "Use at least 10 characters";
  if (password.length > 200) return "That password is too long";
  if (new Set(password).size < 4) return "Use more different characters";
  const lower = password.toLowerCase();
  if (["password", "1234567890", "qwertyuiop", "synapse", "pinaca", "letmein"].some((c) => lower.includes(c) && password.length < c.length + 6)) {
    return "That password is too easy to guess";
  }
  const local = email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return "Do not use your email in your password";
  return null;
}

export const normaliseEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase() : "");
export const validEmail = (e: string) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export interface TokenInput {
  kind: "invite" | "reset";
  email: string;
  name?: string | null;
  makeAdmin?: boolean;
  userId?: string | null;
  createdBy?: string | null;
  hours: number;
}

/** Creates a one-time link token. Earlier unused links of the same kind for this email stop working. */
export async function createAuthToken(t: TokenInput): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await pool().query(`UPDATE auth_tokens SET used_at = now() WHERE kind = $1 AND lower(email) = $2 AND used_at IS NULL`, [t.kind, t.email]);
  await pool().query(
    `INSERT INTO auth_tokens (kind, token_hash, email, name, make_admin, user_id, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + $8::numeric * interval '1 hour')`,
    [t.kind, sha(token), t.email, t.name ?? null, !!t.makeAdmin, t.userId ?? null, t.createdBy ?? null, t.hours],
  );
  return token;
}

export interface AuthToken { id: string; kind: "invite" | "reset"; email: string; name: string | null; make_admin: boolean; user_id: string | null }

/** A valid (unused, unexpired) token, without using it up. */
export async function peekAuthToken(token: unknown, kind: "invite" | "reset"): Promise<AuthToken | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const { rows } = await pool().query(
    `SELECT id, kind, email, name, make_admin, user_id FROM auth_tokens
      WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()`,
    [sha(token), kind],
  );
  return rows[0] ?? null;
}

/** Uses a token up. False if it was already used (two tabs, a replay). */
export async function useAuthToken(id: string): Promise<boolean> {
  const { rowCount } = await pool().query(`UPDATE auth_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL AND expires_at > now()`, [id]);
  return rowCount === 1;
}

/** Sliding-window limit: failed tries by default, or every try with countAll. */
export async function tooManyAttempts(key: string, max: number, minutes: number, countAll = false): Promise<boolean> {
  const { rows } = await pool().query(
    `SELECT count(*)::int AS n FROM auth_attempts WHERE key = $1 AND at > now() - make_interval(mins => $2) ${countAll ? "" : "AND NOT ok"}`,
    [key, minutes],
  );
  return rows[0].n >= max;
}

export async function recordAttempt(keys: string[], ok: boolean): Promise<void> {
  for (const key of keys) await pool().query(`INSERT INTO auth_attempts (key, ok) VALUES ($1, $2)`, [key, ok]);
}

/** Old attempts are only needed for a day. Called by the worker's scheduler. */
export async function pruneAttempts(): Promise<void> {
  await pool().query(`DELETE FROM auth_attempts WHERE at < now() - interval '1 day'`);
  // Old invite and reset links: keep a week for diagnosis, then drop.
  await pool().query(`DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'`);
}

export async function audit(actorId: string | null, action: string, target: string | null): Promise<void> {
  await pool().query(`INSERT INTO admin_audit (actor_id, action, target) VALUES ($1, $2, $3)`, [actorId, action, target]);
}

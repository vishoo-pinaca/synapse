import { cookies } from "next/headers";
import { withUser } from "@ftm/db";
import { sign, verify } from "@ftm/integrations";

export const SESSION_COOKIE = "ftm_session";
const SESSION_DAYS = 14;

interface Cookie { userId: string; workspaceId: string; sv: number }
export interface Session { userId: string; workspaceId: string; email: string; name: string | null; isAdmin: boolean }

/**
 * The signed-in person, checked against the database on every request: a
 * disabled account, a changed password or "sign out everywhere" ends every
 * existing session at once.
 */
export async function getSession(): Promise<Session | null> {
  const c = verify<Cookie>((await cookies()).get(SESSION_COOKIE)?.value);
  if (!c?.userId || !c.workspaceId) return null;
  // Also checks the space in the cookie is really theirs (defence in depth: cookies are signed anyway).
  const { rows } = await withUser(c.userId, (db) =>
    db.query(
      `SELECT u.email, u.name, u.is_admin FROM users u
        WHERE u.id = $1 AND u.disabled_at IS NULL AND u.password_hash IS NOT NULL AND u.session_version = $2
          AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.workspace_id = $3)`,
      [c.userId, c.sv ?? -1, c.workspaceId],
    ),
  );
  if (!rows[0]) return null;
  return { userId: c.userId, workspaceId: c.workspaceId, email: rows[0].email, name: rows[0].name, isAdmin: rows[0].is_admin };
}

export function sessionCookie(s: Cookie) {
  return {
    name: SESSION_COOKIE,
    value: sign(s, SESSION_DAYS * 86400),
    httpOnly: true,
    secure: (process.env.PUBLIC_URL ?? "").startsWith("https:"),
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  };
}

/** Short-lived signed state for OAuth round trips (CSRF protection). */
export const STATE_COOKIE = "ftm_oauth_state";
export function stateCookie(value: string) {
  return { name: STATE_COOKIE, value, httpOnly: true, secure: (process.env.PUBLIC_URL ?? "").startsWith("https:"), sameSite: "lax" as const, path: "/", maxAge: 600 };
}

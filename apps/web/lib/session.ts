import { cookies } from "next/headers";
import { sign, verify } from "@ftm/integrations";

export const SESSION_COOKIE = "ftm_session";
const THIRTY_DAYS = 60 * 60 * 24 * 30;

export interface Session { userId: string; workspaceId: string }

export async function getSession(): Promise<Session | null> {
  return verify<Session>((await cookies()).get(SESSION_COOKIE)?.value);
}

export function sessionCookie(s: Session) {
  return {
    name: SESSION_COOKIE,
    value: sign(s, THIRTY_DAYS),
    httpOnly: true,
    secure: (process.env.PUBLIC_URL ?? "").startsWith("https:"),
    sameSite: "lax" as const,
    path: "/",
    maxAge: THIRTY_DAYS,
  };
}

/** Short-lived signed state for OAuth round trips (CSRF protection). */
export const STATE_COOKIE = "ftm_oauth_state";
export function stateCookie(value: string) {
  return { name: STATE_COOKIE, value, httpOnly: true, secure: (process.env.PUBLIC_URL ?? "").startsWith("https:"), sameSite: "lax" as const, path: "/", maxAge: 600 };
}

import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { googleAuthUrl, sign } from "@ftm/integrations";
import { getSession, stateCookie } from "../../../../../lib/session";

// Connect Gmail and Calendar (signed-in users only).
//   ?account=x@y  reconnect that account     ?another=1  pick any other Google account
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.redirect(`${process.env.PUBLIC_URL}/`);
  const q = new URL(req.url).searchParams;
  const account = q.get("account");
  const hint = q.get("another") ? undefined : account && /^[^\s@]+@[^\s@]+$/.test(account) ? account : session.email;
  const nonce = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(googleAuthUrl(nonce, "connect", hint));
  res.cookies.set(stateCookie(sign({ nonce, mode: "connect", userId: session.userId }, 600)));
  return res;
}

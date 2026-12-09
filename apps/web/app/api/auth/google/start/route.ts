import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { googleAuthUrl, sign } from "@ftm/integrations";
import { getSession, stateCookie } from "../../../../../lib/session";

// Connect Gmail and Calendar (signed-in users only).
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.redirect(`${process.env.PUBLIC_URL}/`);
  const nonce = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(googleAuthUrl(nonce, "connect", session.email));
  res.cookies.set(stateCookie(sign({ nonce, mode: "connect", userId: session.userId }, 600)));
  return res;
}

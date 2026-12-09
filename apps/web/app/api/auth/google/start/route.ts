import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { googleAuthUrl, sign } from "@ftm/integrations";
import { getSession, stateCookie } from "../../../../../lib/session";

// /api/auth/google/start            sign in (name and email only)
// /api/auth/google/start?connect=1  connect Gmail and Calendar (signed in only)
export async function GET(req: NextRequest) {
  const connect = req.nextUrl.searchParams.get("connect") === "1";
  if (connect && !(await getSession())) return NextResponse.redirect(`${process.env.PUBLIC_URL}/`);
  const mode = connect ? "connect" : "signin";
  const nonce = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(googleAuthUrl(nonce, mode));
  res.cookies.set(stateCookie(sign({ nonce, mode }, 600)));
  return res;
}

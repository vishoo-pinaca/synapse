import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { sign, slackInstallUrl } from "@ftm/integrations";
import { getSession, stateCookie } from "../../../../../lib/session";

export async function GET() {
  if (!(await getSession())) return NextResponse.redirect(`${process.env.PUBLIC_URL}/`);
  const nonce = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(slackInstallUrl(nonce));
  res.cookies.set(stateCookie(sign({ nonce }, 600)));
  return res;
}

import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { googleAuthUrl, sign } from "@ftm/integrations";
import { stateCookie } from "../../../../../lib/session";

export async function GET() {
  const nonce = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(googleAuthUrl(nonce));
  res.cookies.set(stateCookie(sign({ nonce }, 600)));
  return res;
}

import { NextResponse, type NextRequest } from "next/server";
import { exchangeGoogleCode, hasGmail, saveConnection, verify } from "@ftm/integrations";
import { STATE_COOKIE, getSession } from "../../../../../lib/session";

// Google is only used to connect Gmail and Calendar to an account that is
// already signed in (with email and password). It is not a way to sign in.
export async function GET(req: NextRequest) {
  const base = process.env.PUBLIC_URL!;
  const session = await getSession();
  const code = req.nextUrl.searchParams.get("code");
  const state = verify<{ nonce: string; mode?: string; userId?: string }>(req.cookies.get(STATE_COOKIE)?.value);
  if (!session || !code || !state || state.nonce !== req.nextUrl.searchParams.get("state") || state.userId !== session.userId) {
    return NextResponse.redirect(`${base}/?error=google`);
  }
  const { info, credentials } = await exchangeGoogleCode(code);
  if (!credentials || !hasGmail(credentials.scope)) return NextResponse.redirect(`${base}/?error=gmail_scope`);
  await saveConnection(session.workspaceId, "google", info.email.toLowerCase(), credentials);
  const res = NextResponse.redirect(`${base}/?connected=google`);
  res.cookies.delete(STATE_COOKIE);
  return res;
}

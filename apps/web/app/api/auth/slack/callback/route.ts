import { NextResponse, type NextRequest } from "next/server";
import { withWorkspace } from "@ftm/db";
import { exchangeSlackCode, saveConnection, slackAccountRef, verify } from "@ftm/integrations";
import { STATE_COOKIE, getSession } from "../../../../../lib/session";

export async function GET(req: NextRequest) {
  const base = process.env.PUBLIC_URL!;
  const session = await getSession();
  const code = req.nextUrl.searchParams.get("code");
  const state = verify<{ nonce: string; userId?: string }>(req.cookies.get(STATE_COOKIE)?.value);
  if (!session || !code || !state || state.nonce !== req.nextUrl.searchParams.get("state") || state.userId !== session.userId) {
    return NextResponse.redirect(`${base}/?error=slack`);
  }
  const { teamId, teamName, credentials } = await exchangeSlackCode(code);
  if (!credentials.user_token) return NextResponse.redirect(`${base}/?error=slack_user`);
  // One connection per person: their own Slack account in this team.
  await saveConnection(session.workspaceId, "slack", slackAccountRef(teamId, credentials.authed_user_id), credentials,
    { team_name: teamName, team_id: teamId }, teamId);
  // Link the installer's Slack account to their own person record.
  await withWorkspace(session.workspaceId, (db) =>
    db.query(`UPDATE people SET slack_user_id = $1 WHERE is_me`, [credentials.authed_user_id]),
  );
  const res = NextResponse.redirect(`${base}/?connected=slack`);
  res.cookies.delete(STATE_COOKIE);
  return res;
}

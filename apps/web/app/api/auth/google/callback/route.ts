import { NextResponse, type NextRequest } from "next/server";
import { pool, withUser, withWorkspace } from "@ftm/db";
import { exchangeGoogleCode, hasGmail, saveConnection, verify } from "@ftm/integrations";
import { STATE_COOKIE, getSession, sessionCookie } from "../../../../../lib/session";

export async function GET(req: NextRequest) {
  const base = process.env.PUBLIC_URL!;
  const code = req.nextUrl.searchParams.get("code");
  const state = verify<{ nonce: string; mode?: "signin" | "connect" }>(req.cookies.get(STATE_COOKIE)?.value);
  if (!code || !state || state.nonce !== req.nextUrl.searchParams.get("state")) {
    return NextResponse.redirect(`${base}/?error=signin`);
  }

  const { info, credentials } = await exchangeGoogleCode(code);
  const email = info.email.toLowerCase();

  if (state.mode === "connect") {
    // Connecting Gmail and Calendar to the space of whoever is signed in.
    const session = await getSession();
    if (!session) return NextResponse.redirect(`${base}/?error=signin`);
    if (!credentials || !hasGmail(credentials.scope)) return NextResponse.redirect(`${base}/?error=gmail_scope`);
    await saveConnection(session.workspaceId, "google", email, credentials);
    const res = NextResponse.redirect(`${base}/?connected=google`);
    res.cookies.delete(STATE_COOKIE);
    return res;
  }

  // Find or create the user.
  const { rows } = await pool().query(
    `INSERT INTO users (email, name, google_sub) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET google_sub = EXCLUDED.google_sub, name = COALESCE(users.name, EXCLUDED.name)
     RETURNING id`,
    [email, info.name ?? null, info.sub],
  );
  const userId: string = rows[0].id;

  // Their workspace, or a new one: each founder who signs up gets their own.
  let workspaceId: string | undefined = await withUser(userId, async (db) =>
    (await db.query(`SELECT workspace_id FROM memberships WHERE user_id = $1 ORDER BY role = 'owner' DESC LIMIT 1`, [userId])).rows[0]?.workspace_id,
  );
  if (!workspaceId) {
    // Everyone gets their own private space; nobody else is a member of it.
    workspaceId = (await pool().query(`INSERT INTO workspaces (name) VALUES ($1) RETURNING id`, [info.name ?? email])).rows[0].id as string;
    await withWorkspace(workspaceId, async (db) => {
      await db.query(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [workspaceId, userId]);
      await db.query(
        `INSERT INTO people (workspace_id, name, email, preferred_channel, is_me) VALUES ($1, $2, $3, 'email', true)`,
        [workspaceId, info.name ?? email, email],
      );
    });
  }

  const res = NextResponse.redirect(`${base}/`);
  res.cookies.set(sessionCookie({ userId, workspaceId }));
  res.cookies.delete(STATE_COOKIE);
  return res;
}

// System emails (invites, password resets), sent through a connected Gmail
// account named in MAIL_FROM_ACCOUNT (for example the admin's). No outside mail service.
import { withWorkspace } from "@ftm/db";
import { gmailBase, googleAccessToken, hasGmail, type GoogleCredentials } from "./google.js";
import { buildEmail } from "./reply.js";
import { getConnection, workspacesFor } from "./store.js";

export function mailerAccount(): string | null {
  return process.env.MAIL_FROM_ACCOUNT?.trim().toLowerCase() || null;
}

/** True if sent. False if no sending account is set up; the caller then shows the link to copy instead. */
export async function sendSystemEmail(to: string, subject: string, body: string): Promise<boolean> {
  const account = mailerAccount();
  if (!account) return false;
  for (const ws of await workspacesFor("google", account)) {
    const conn = await withWorkspace(ws, (db) => getConnection<GoogleCredentials>(db, "google", account));
    if (!conn || !hasGmail(conn.credentials.scope)) continue;
    const token = await googleAccessToken(conn.credentials);
    const raw = buildEmail({ from: `Synapse <${account}>`, to, subject, inReplyTo: null, references: null, body });
    const res = await fetch(`${gmailBase()}/messages/send`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    if (!res.ok) throw new Error(`Could not send email: ${res.status}`);
    return true;
  }
  return false;
}

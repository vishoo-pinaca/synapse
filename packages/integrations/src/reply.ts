// Sends a reply on the channel a task came from, in the same thread.
import { withWorkspace } from "@ftm/db";
import { formatAddress, gmailBase, googleAccessToken, replyAllRecipients, type GoogleCredentials } from "./google.js";
import { slackApi, type SlackCredentials } from "./slack.js";
import { sendWhatsAppText, type WhatsAppCredentials } from "./whatsapp.js";
import { getConnection } from "./store.js";

export interface ReplyTarget {
  source: string;
  sender: string | null;
  subject: string | null;
  reply_meta: Record<string, any>;
}

export async function sendReply(workspaceId: string, target: ReplyTarget, text: string): Promise<void> {
  const meta = target.reply_meta ?? {};
  if (target.source === "gmail") {
    const conn = await withWorkspace(workspaceId, (db) => getConnection<GoogleCredentials>(db, "google", meta.account));
    if (!conn) throw new Error("Gmail is not connected");
    const token = await googleAccessToken(conn.credentials);
    const { to, cc } = replyAllRecipients(
      { from: meta.from ?? target.sender, reply_to: meta.reply_to, to_list: meta.to_list, cc_list: meta.cc_list },
      [conn.accountRef],
    );
    if (!to.length) throw new Error("Could not work out who to reply to");
    const raw = buildEmail({
      from: conn.accountRef,
      to: to.map(formatAddress).join(", "),
      cc: cc.length ? cc.map(formatAddress).join(", ") : null,
      subject: replySubject(meta.subject ?? target.subject ?? ""),
      inReplyTo: meta.message_id ?? null,
      references: [meta.references, meta.message_id].filter(Boolean).join(" ") || null,
      body: text,
    });
    const res = await fetch(`${gmailBase()}/messages/send`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw, threadId: meta.thread_id }),
    });
    if (!res.ok) throw new Error(`Gmail send failed: ${res.status} ${await res.text()}`);
    return;
  }
  if (target.source === "slack") {
    const conn = await withWorkspace(workspaceId, async (db) => {
      const ref = (await db.query(`SELECT account_ref FROM connections WHERE provider = 'slack' AND config->>'team_id' = $1 AND status = 'active' LIMIT 1`, [meta.team_id])).rows[0]?.account_ref;
      return ref ? getConnection<SlackCredentials>(db, "slack", ref) : null;
    });
    if (!conn) throw new Error("Slack is not connected");
    // Always as the person, from their own account, in the same channel and thread.
    if (!conn.credentials.user_token) throw new Error("Reconnect Slack to reply as yourself");
    await slackApi(conn.credentials.user_token, "chat.postMessage", { channel: meta.channel, ...(meta.thread_ts ? { thread_ts: meta.thread_ts } : {}), text });
    return;
  }
  if (target.source === "whatsapp") {
    // Messages read through the linked-device bridge are answered by hand, in WhatsApp.
    if (meta.via === "bridge") throw new Error("Reply to this one yourself in WhatsApp");
    const conn = await withWorkspace(workspaceId, (db) => getConnection<WhatsAppCredentials>(db, "whatsapp", meta.phone_number_id));
    if (!conn) throw new Error("WhatsApp is not connected");
    await sendWhatsAppText(conn.credentials, meta.from, text, meta.message_id);
    return;
  }
  throw new Error(`Replies are not possible for ${target.source} tasks`);
}

export function replySubject(subject: string): string {
  return /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`;
}

/** RFC 2822 message, base64url-encoded as the Gmail API expects. */
export function buildEmail(m: { from: string; to: string; cc?: string | null; subject: string; inReplyTo: string | null; references: string | null; body: string }): string {
  const clean = (s: string) => s.replace(/[\r\n]+/g, " "); // no header injection
  const enc = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);
  const headers = [
    `From: ${clean(m.from)}`,
    `To: ${clean(m.to)}`,
    ...(m.cc ? [`Cc: ${clean(m.cc)}`] : []),
    `Subject: ${enc(clean(m.subject))}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${clean(m.inReplyTo)}`] : []),
    ...(m.references ? [`References: ${clean(m.references)}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(m.body).toString("base64").replace(/(.{76})/g, "$1\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}`).toString("base64url");
}

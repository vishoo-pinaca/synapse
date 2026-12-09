// Sends a reply on the channel a task came from, in the same thread.
import { withWorkspace } from "@ftm/db";
import { googleAccessToken, type GoogleCredentials } from "./google.js";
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
    const raw = buildEmail({
      from: conn.accountRef,
      to: meta.to ?? target.sender,
      subject: replySubject(meta.subject ?? target.subject ?? ""),
      inReplyTo: meta.message_id ?? null,
      references: [meta.references, meta.message_id].filter(Boolean).join(" ") || null,
      body: text,
    });
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw, threadId: meta.thread_id }),
    });
    if (!res.ok) throw new Error(`Gmail send failed: ${res.status} ${await res.text()}`);
    return;
  }
  if (target.source === "slack") {
    const conn = await withWorkspace(workspaceId, (db) => getConnection<SlackCredentials>(db, "slack", meta.team_id));
    if (!conn) throw new Error("Slack is not connected");
    // As the founder when we have their token, otherwise as the app.
    const token = conn.credentials.user_token ?? conn.credentials.bot_token;
    await slackApi(token, "chat.postMessage", { channel: meta.channel, thread_ts: meta.thread_ts, text });
    return;
  }
  if (target.source === "whatsapp") {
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
export function buildEmail(m: { from: string; to: string; subject: string; inReplyTo: string | null; references: string | null; body: string }): string {
  const enc = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);
  const headers = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Subject: ${enc(m.subject)}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${m.inReplyTo}`] : []),
    ...(m.references ? [`References: ${m.references}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(m.body).toString("base64").replace(/(.{76})/g, "$1\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}`).toString("base64url");
}

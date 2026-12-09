// Sends a reply on the channel a task came from, in the same thread.
import { withWorkspace } from "@ftm/db";
import { formatAddress, gmailBase, googleAccessToken, replyAllRecipients, type GoogleCredentials } from "./google.js";
import { slackApi, SlackApiError, type SlackCredentials } from "./slack.js";
import { ReconnectNeeded, UserError } from "./errors.js";
import { markReconnect } from "./store.js";
import { sendWhatsAppText, type WhatsAppCredentials } from "./whatsapp.js";
import { getConnection } from "./store.js";

export interface ReplyTarget {
  source: string;
  sender: string | null;
  subject: string | null;
  reply_meta: Record<string, any>;
}

/** Longest reply each channel accepts. */
export const REPLY_LIMITS: Record<string, number> = { gmail: 50_000, slack: 39_000, whatsapp: 4_000 };

const SLACK_REASONS: Record<string, string> = {
  not_in_channel: "You are no longer in that Slack channel, so the reply was not sent.",
  channel_not_found: "That Slack conversation no longer exists or you lost access to it.",
  is_archived: "That Slack channel is archived, so the reply was not sent.",
  msg_too_long: "That reply is too long for Slack.",
  restricted_action: "Your Slack admin does not allow posting there.",
  ratelimited: "Slack is busy. Wait a minute and send again.",
};

export async function sendReply(workspaceId: string, target: ReplyTarget, text: string): Promise<void> {
  const limit = REPLY_LIMITS[target.source];
  if (limit && text.length > limit) throw new UserError(`That reply is too long for ${target.source} (limit ${limit.toLocaleString("en")} characters).`);
  try {
    await send(workspaceId, target, text);
  } catch (err) {
    if (err instanceof ReconnectNeeded) {
      const ref = await accountFor(workspaceId, target);
      if (ref) await markReconnect(workspaceId, err.provider, ref);
      throw err;
    }
    if (err instanceof SlackApiError) throw new UserError(SLACK_REASONS[err.code] ?? `Slack did not accept the reply (${err.code}).`, 502);
    throw err;
  }
}

async function accountFor(workspaceId: string, target: ReplyTarget): Promise<string | null> {
  const meta = target.reply_meta ?? {};
  if (target.source === "gmail") return meta.account ?? null;
  if (target.source === "whatsapp") return meta.phone_number_id ?? null;
  return withWorkspace(workspaceId, async (db) =>
    (await db.query(`SELECT account_ref FROM connections WHERE provider = 'slack' AND config->>'team_id' = $1 LIMIT 1`, [meta.team_id])).rows[0]?.account_ref ?? null,
  );
}

/** Says whether a connection is missing or only needs a reconnect. */
async function missing(workspaceId: string, provider: "google" | "slack" | "whatsapp", name: string): Promise<never> {
  const needs = await withWorkspace(workspaceId, async (db) =>
    (await db.query(`SELECT 1 FROM connections WHERE provider = $1 AND status = 'reconnect'`, [provider])).rowCount,
  );
  if (needs) throw new ReconnectNeeded(provider);
  throw new UserError(`${name} is not connected any more. Connect it in Apps to reply from here.`);
}

async function send(workspaceId: string, target: ReplyTarget, text: string): Promise<void> {
  const meta = target.reply_meta ?? {};
  if (target.source === "gmail") {
    const conn = await withWorkspace(workspaceId, (db) => getConnection<GoogleCredentials>(db, "google", meta.account));
    if (!conn) return missing(workspaceId, "google", "Gmail");
    const token = await googleAccessToken(conn.credentials);
    const { to, cc } = replyAllRecipients(
      { from: meta.from ?? target.sender, reply_to: meta.reply_to, to_list: meta.to_list, cc_list: meta.cc_list },
      [conn.accountRef],
    );
    if (!to.length) throw new UserError("Could not work out who to reply to");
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
    if (res.status === 401) throw new ReconnectNeeded("google");
    if (res.status === 403) throw new ReconnectNeeded("google", "Gmail did not allow sending. Open Apps and connect Gmail again, allowing send.");
    if (!res.ok) throw new Error(`Gmail send failed: ${res.status} ${await res.text()}`);
    return;
  }
  if (target.source === "slack") {
    const conn = await withWorkspace(workspaceId, async (db) => {
      const ref = (await db.query(`SELECT account_ref FROM connections WHERE provider = 'slack' AND config->>'team_id' = $1 AND status = 'active' LIMIT 1`, [meta.team_id])).rows[0]?.account_ref;
      return ref ? getConnection<SlackCredentials>(db, "slack", ref) : null;
    });
    if (!conn) return missing(workspaceId, "slack", "Slack");
    // Always as the person, from their own account, in the same channel and thread.
    if (!conn.credentials.user_token) throw new ReconnectNeeded("slack", "Reconnect Slack in Apps to reply as yourself.");
    await slackApi(conn.credentials.user_token, "chat.postMessage", { channel: meta.channel, ...(meta.thread_ts ? { thread_ts: meta.thread_ts } : {}), text });
    return;
  }
  if (target.source === "whatsapp") {
    // Messages read through the linked-device bridge are answered by hand, in WhatsApp.
    if (meta.via === "bridge") throw new UserError("Reply to this one yourself in WhatsApp");
    const conn = await withWorkspace(workspaceId, (db) => getConnection<WhatsAppCredentials>(db, "whatsapp", meta.phone_number_id));
    if (!conn) return missing(workspaceId, "whatsapp", "The WhatsApp bot");
    await sendWhatsAppText(conn.credentials, meta.from, text, meta.message_id);
    return;
  }
  throw new UserError(`Replies are not possible for ${target.source} tasks`);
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

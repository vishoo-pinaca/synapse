// Slack app install (OAuth v2), request signing, and event normalisation.
import { ReconnectNeeded, SLACK_AUTH_ERRORS } from "./errors.js";
import { createHmac } from "node:crypto";
import { required } from "@ftm/db";
import { safeEqual } from "./crypto.js";

export const SLACK_BOT_SCOPES = [
  "app_mentions:read", "channels:history", "groups:history", "im:history", "im:write", "chat:write", "users:read", "users:read.email",
];
// User scopes: read only what this person can already see, and reply as them.
export const SLACK_USER_SCOPES = [
  "channels:history", "groups:history", "im:history", "mpim:history",
  "channels:read", "groups:read", "im:read", "mpim:read", "chat:write",
];

export interface SlackCredentials {
  bot_token: string;
  bot_user_id: string;
  user_token: string | null;
  authed_user_id: string;
}

const redirectUri = () => `${required("PUBLIC_URL")}/api/auth/slack/callback`;

export function slackInstallUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: required("SLACK_CLIENT_ID"),
    scope: SLACK_BOT_SCOPES.join(","),
    user_scope: SLACK_USER_SCOPES.join(","),
    redirect_uri: redirectUri(),
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${q}`;
}

export async function exchangeSlackCode(code: string): Promise<{ teamId: string; teamName: string; credentials: SlackCredentials }> {
  const res = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: required("SLACK_CLIENT_ID"),
      client_secret: required("SLACK_CLIENT_SECRET"),
      code,
      redirect_uri: redirectUri(),
    }),
  });
  const data = (await res.json()) as {
    ok: boolean;
    error?: string;
    access_token: string;
    bot_user_id: string;
    team: { id: string; name: string };
    authed_user: { id: string; access_token?: string };
  };
  if (!data.ok) throw new Error(`Slack install failed: ${data.error}`);
  return {
    teamId: data.team.id,
    teamName: data.team.name,
    credentials: {
      bot_token: data.access_token,
      bot_user_id: data.bot_user_id,
      user_token: data.authed_user.access_token ?? null,
      authed_user_id: data.authed_user.id,
    },
  };
}

/** Verifies Slack's v0 request signature; rejects requests older than 5 minutes (replays). */
export function verifySlackSignature(rawBody: string, timestamp: string | null, signature: string | null, now = Date.now()): boolean {
  if (!timestamp || !signature) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const expected = "v0=" + createHmac("sha256", required("SLACK_SIGNING_SECRET")).update(`v0:${timestamp}:${rawBody}`).digest("hex");
  return safeEqual(expected, signature);
}

export interface SlackMessageEvent {
  type: string;
  subtype?: string;
  channel: string;
  channel_type?: string;
  user?: string;
  bot_id?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
}

/** Only real human messages: no bot posts, edits, joins or deletions. */
export function isIngestible(e: SlackMessageEvent): boolean {
  if (e.type !== "message" && e.type !== "app_mention") return false;
  if (e.bot_id || !e.user || !e.text?.trim()) return false;
  return !e.subtype || e.subtype === "file_share" || e.subtype === "thread_broadcast";
}

export class SlackApiError extends Error {
  constructor(public method: string, public code: string) {
    super(`Slack ${method} failed: ${code}`);
  }
}

export async function slackApi<T>(token: string, method: string, params: Record<string, string>): Promise<T> {
  // POST form-encoded: works for every Web API method, reads and writes alike.
  const res = await fetch(`${process.env.SLACK_API_URL ?? "https://slack.com/api"}/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)),
  });
  if (res.status === 429) throw new SlackApiError(method, "ratelimited");
  const data = (await res.json()) as { ok: boolean; error?: string } & T;
  if (!data.ok) {
    if (SLACK_AUTH_ERRORS.has(data.error ?? "")) throw new ReconnectNeeded("slack");
    throw new SlackApiError(method, data.error ?? "unknown_error");
  }
  return data;
}

export async function slackPermalink(token: string, channel: string, ts: string): Promise<string | null> {
  try {
    return (await slackApi<{ permalink: string }>(token, "chat.getPermalink", { channel, message_ts: ts })).permalink;
  } catch {
    return null;
  }
}

export async function slackUserName(token: string, user: string): Promise<string | null> {
  try {
    const r = await slackApi<{ user: { real_name?: string; name: string } }>(token, "users.info", { user });
    return r.user.real_name || r.user.name;
  } catch {
    return null;
  }
}

/** Where a Slack message is, for showing it: "#marketing", "DM", "Group DM". */
export interface SlackPlace { kind: "channel" | "dm" | "group_dm"; name: string | null; members: string[] }

const placeCache = new Map<string, { at: number; place: SlackPlace | null }>();

/**
 * The conversation as this person sees it, through their own token. Null when
 * they cannot see it or are not in it, which is how privacy is kept: one
 * person's messages never reach another person's list.
 */
export async function slackPlaceFor(userToken: string, userId: string, channel: string): Promise<SlackPlace | null> {
  const key = `${userId}:${channel}`;
  const hit = placeCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.place;
  let place: SlackPlace | null = null;
  try {
    const info = await slackApi<{ channel: { name?: string; is_im?: boolean; is_mpim?: boolean } }>(userToken, "conversations.info", { channel });
    const members = (await slackApi<{ members: string[] }>(userToken, "conversations.members", { channel, limit: "1000" })).members;
    if (members.includes(userId)) {
      const c = info.channel;
      place = { kind: c.is_im ? "dm" : c.is_mpim ? "group_dm" : "channel", name: c.is_im || c.is_mpim ? null : (c.name ?? null), members };
    }
  } catch {
    place = null; // channel_not_found, not_in_channel, missing_scope: not theirs
  }
  placeCache.set(key, { at: Date.now(), place });
  return place;
}

/** Is this message for this person? DMs and group DMs they are in; channel messages that mention them, or where they hand work to someone. */
export function slackRelevant(e: SlackMessageEvent, userId: string, place: SlackPlace | null): boolean {
  if (!place) return false;
  if (place.kind !== "channel") return true;
  const text = e.text ?? "";
  if (text.includes(`<@${userId}>`)) return true;
  return e.user === userId && /<@U[A-Z0-9]+>/.test(text);
}

export const slackAccountRef = (teamId: string, userId: string) => `${teamId}:${userId}`;

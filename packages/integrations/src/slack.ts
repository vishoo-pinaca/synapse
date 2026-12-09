// Slack app install (OAuth v2), request signing, and event normalisation.
import { createHmac } from "node:crypto";
import { required } from "@ftm/db";
import { safeEqual } from "./crypto.js";

export const SLACK_BOT_SCOPES = [
  "app_mentions:read", "channels:history", "groups:history", "im:history", "im:write", "chat:write", "users:read", "users:read.email",
];
export const SLACK_USER_SCOPES = ["channels:history", "groups:history", "im:history", "mpim:history", "chat:write"];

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

export async function slackApi<T>(token: string, method: string, params: Record<string, string>): Promise<T> {
  // POST form-encoded: works for every Web API method, reads and writes alike.
  const res = await fetch(`${process.env.SLACK_API_URL ?? "https://slack.com/api"}/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)),
  });
  const data = (await res.json()) as { ok: boolean; error?: string } & T;
  if (!data.ok) throw new Error(`Slack ${method} failed: ${data.error}`);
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

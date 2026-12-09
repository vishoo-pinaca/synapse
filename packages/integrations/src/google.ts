// Google sign-in (OAuth 2.0) and Gmail reading, over Google's REST APIs directly.
import { required } from "@ftm/db";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive.file",
];

export interface GoogleCredentials {
  refresh_token: string;
  scope: string;
}

const redirectUri = () => `${required("PUBLIC_URL")}/api/auth/google/callback`;

export function googleAuthUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: required("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent", // always return a refresh token
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
  id_token?: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: required("GOOGLE_CLIENT_ID"),
      client_secret: required("GOOGLE_CLIENT_SECRET"),
      ...body,
    }),
  });
  if (!res.ok) throw new Error(`Google token request failed: ${res.status} ${await res.text()}`);
  return res.json() as Promise<TokenResponse>;
}

export async function exchangeGoogleCode(code: string) {
  const tokens = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
  if (!tokens.refresh_token) throw new Error("Google returned no refresh token");
  const info = await googleGet<{ sub: string; email: string; name?: string; hd?: string }>(
    tokens.access_token,
    "https://openidconnect.googleapis.com/v1/userinfo",
  );
  return { info, credentials: { refresh_token: tokens.refresh_token, scope: tokens.scope } satisfies GoogleCredentials };
}

// Access tokens live about an hour; cache per refresh token in memory.
const cache = new Map<string, { token: string; expires: number }>();

export async function googleAccessToken(creds: GoogleCredentials): Promise<string> {
  const hit = cache.get(creds.refresh_token);
  if (hit && hit.expires > Date.now() + 60_000) return hit.token;
  const t = await tokenRequest({ refresh_token: creds.refresh_token, grant_type: "refresh_token" });
  cache.set(creds.refresh_token, { token: t.access_token, expires: Date.now() + t.expires_in * 1000 });
  return t.access_token;
}

export class GoogleApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function googleGet<T>(accessToken: string, url: string): Promise<T> {
  const res = await fetch(url, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new GoogleApiError(res.status, `GET ${url.split("?")[0]} failed: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Gmail
// ---------------------------------------------------------------------------

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

export interface GmailMessage {
  id: string;
  threadId: string;
  from: string | null;
  fromName: string | null;
  subject: string | null;
  body: string;
  receivedAt: Date;
  permalink: string;
  messageIdHeader: string | null;
  references: string | null;
}

export async function gmailCurrentHistoryId(token: string): Promise<string> {
  return (await googleGet<{ historyId: string }>(token, `${GMAIL}/profile`)).historyId;
}

/** Ids of inbox messages added since `historyId`, and the new history id to store. */
export async function gmailNewMessageIds(token: string, historyId: string): Promise<{ ids: string[]; historyId: string }> {
  const ids = new Set<string>();
  let pageToken: string | undefined;
  let latest = historyId;
  do {
    const q = new URLSearchParams({ startHistoryId: historyId, historyTypes: "messageAdded", labelId: "INBOX" });
    if (pageToken) q.set("pageToken", pageToken);
    const page = await googleGet<{
      history?: { messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[];
      historyId: string;
      nextPageToken?: string;
    }>(token, `${GMAIL}/history?${q}`);
    for (const h of page.history ?? []) for (const m of h.messagesAdded ?? []) ids.add(m.message.id);
    latest = page.historyId;
    pageToken = page.nextPageToken;
  } while (pageToken);
  return { ids: [...ids], historyId: latest };
}

/** Recent inbox message ids, used once on first connect. */
export async function gmailRecentIds(token: string, query = "in:inbox newer_than:1d", max = 50): Promise<string[]> {
  const q = new URLSearchParams({ q: query, maxResults: String(max) });
  const res = await googleGet<{ messages?: { id: string }[] }>(token, `${GMAIL}/messages?${q}`);
  return (res.messages ?? []).map((m) => m.id);
}

interface GmailPart {
  mimeType: string;
  body?: { data?: string };
  parts?: GmailPart[];
  headers?: { name: string; value: string }[];
}

export async function gmailGetMessage(token: string, id: string): Promise<GmailMessage> {
  const m = await googleGet<{ id: string; threadId: string; internalDate: string; payload: GmailPart }>(
    token,
    `${GMAIL}/messages/${id}?format=full`,
  );
  const header = (n: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? null;
  const fromRaw = header("from");
  const match = fromRaw?.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return {
    id: m.id,
    threadId: m.threadId,
    from: match ? match[2] : fromRaw,
    fromName: match ? match[1] || null : null,
    subject: header("subject"),
    body: extractText(m.payload),
    receivedAt: new Date(Number(m.internalDate)),
    permalink: `https://mail.google.com/mail/u/0/#all/${m.threadId}`,
    messageIdHeader: header("message-id"),
    references: header("references"),
  };
}

/** Prefers text/plain; falls back to text/html with tags stripped. Drops quoted replies. */
export function extractText(part: GmailPart): string {
  const plain = findPart(part, "text/plain");
  if (plain) return stripQuoted(decode(plain));
  const html = findPart(part, "text/html");
  if (html) return stripQuoted(htmlToText(decode(html)));
  return "";
}

function findPart(part: GmailPart, mime: string): GmailPart | null {
  if (part.mimeType === mime && part.body?.data) return part;
  for (const p of part.parts ?? []) {
    const found = findPart(p, mime);
    if (found) return found;
  }
  return null;
}

const decode = (p: GmailPart) => Buffer.from(p.body!.data!, "base64url").toString("utf8");

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/** Cuts the quoted history of a reply ("On Mon, X wrote:" and "> " lines). */
export function stripQuoted(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (const line of lines) {
    if (/^On .+wrote:\s*$/.test(line.trim()) || /^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim())) break;
    if (line.startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

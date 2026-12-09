import { randomUUID } from "node:crypto";
import { withWorkspace, type Db } from "@ftm/db";
import { getSession, type Session } from "./session";

/** Request body as an object; a missing or broken body becomes {} so checks answer 400, not 500. */
export async function readJson(req: Request): Promise<any> {
  try {
    const v = await req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/**
 * Turns an unexpected error into a safe answer. Database details never reach the
 * browser; the log line carries a short reference the person can quote.
 */
export function failure(err: unknown): Response {
  // Messages written for people (e.g. "Slack needs reconnecting") pass through as they are.
  if (err instanceof Error && err.name === "UserError") {
    return Response.json({ error: err.message }, { status: (err as { status?: number }).status ?? 400 });
  }
  const code = (err as { code?: string })?.code;
  if (code === "22P02" || code === "22007" || code === "22008") return Response.json({ error: "Not found" }, { status: 404 }); // malformed id or date
  if (code === "23505") return Response.json({ error: "That already exists" }, { status: 409 });
  if (code === "23503") return Response.json({ error: "That refers to something that no longer exists" }, { status: 409 });
  if (code === "22001") return Response.json({ error: "That text is too long" }, { status: 400 });
  const ref = randomUUID().slice(0, 8);
  console.error(`[error ${ref}]`, err);
  return Response.json({ error: `Something went wrong (reference ${ref}). Please try again.` }, { status: 500 });
}

/** Runs a handler for a signed-in user inside their workspace, or answers 401. */
export async function authed(fn: (db: Db, s: Session) => Promise<Response>): Promise<Response> {
  const s = await getSession();
  if (!s) return Response.json({ error: "Sign in first" }, { status: 401 });
  try {
    return await withWorkspace(s.workspaceId, (db) => fn(db, s));
  } catch (err) {
    return failure(err);
  }
}

export const bad = (error: string) => Response.json({ error }, { status: 400 });

export const TASK_COLUMNS = `
  t.id, t.title, t.details, t.status, t.priority, t.area, t.source, t.source_link, t.tags,
  t.due_at, t.owner_id, o.name AS owner_name, COALESCE(o.is_me, false) AS owner_is_me,
  t.waiting_on_id, w.name AS waiting_on_name, t.day_rank, t.board_rank, t.confidence, t.created_at,
  (SELECT r.source IN ('gmail','slack','whatsapp') AND COALESCE(r.reply_meta->>'via', '') <> 'bridge'
     FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
    WHERE ts.task_id = t.id AND NOT ts.is_duplicate LIMIT 1) AS can_reply,
  (SELECT jsonb_build_object('group', r.reply_meta->>'group', 'phone', r.reply_meta->>'phone')
     FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
    WHERE ts.task_id = t.id AND NOT ts.is_duplicate AND r.reply_meta->>'via' = 'bridge' LIMIT 1) AS manual_reply,
  (SELECT r.sender_name FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
    WHERE ts.task_id = t.id AND NOT ts.is_duplicate LIMIT 1) AS from_name,
  (SELECT jsonb_build_object('subject', r.subject, 'channel_name', r.reply_meta->>'channel_name', 'place', r.reply_meta->>'place',
          'group', r.reply_meta->>'group', 'cc', r.reply_meta->>'cc_list', 'to', r.reply_meta->>'to_list')
     FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
    WHERE ts.task_id = t.id AND NOT ts.is_duplicate LIMIT 1) AS origin,
  (SELECT left(r.body, 400) FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
    WHERE ts.task_id = t.id AND NOT ts.is_duplicate LIMIT 1) AS quote,
  (SELECT count(*)::int FROM task_sources ts WHERE ts.task_id = t.id AND ts.is_duplicate) AS duplicates`;
export const TASK_FROM = `FROM tasks t LEFT JOIN people o ON o.id = t.owner_id LEFT JOIN people w ON w.id = t.waiting_on_id`;

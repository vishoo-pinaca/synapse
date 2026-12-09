import { withWorkspace, type Db } from "@ftm/db";
import { getSession, type Session } from "./session";

/** Runs a handler for a signed-in user inside their workspace, or answers 401. */
export async function authed(fn: (db: Db, s: Session) => Promise<Response>): Promise<Response> {
  const s = await getSession();
  if (!s) return Response.json({ error: "Sign in first" }, { status: 401 });
  try {
    return await withWorkspace(s.workspaceId, (db) => fn(db, s));
  } catch (err) {
    console.error(err);
    return Response.json({ error: err instanceof Error ? err.message : "Something went wrong" }, { status: 500 });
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

// A WhatsApp reply to an earlier message updates the task(s) that message created,
// instead of going through the pipeline as a new message.
import type { ReplyUpdate } from "@ftm/ai";
import type { Db } from "@ftm/db";

export interface QuotedTask {
  id: string;
  title: string;
  details: string | null;
  status: string;
  priority: string;
  area: string;
  due_at: Date | null;
  owner_id: string | null;
  owner_name: string | null;
  owner_phone: string | null;
  waiting_on_id: string | null;
}

export interface Quoted {
  original: { senderName: string | null; body: string };
  tasks: QuotedTask[];
}

/**
 * The message a reply quotes and the open tasks linked to it. The id is either the
 * quoted message's own id or, on the bot, the id of the "Added: ..." confirmation
 * sent for it. Row-level security keeps this inside the workspace.
 */
export async function findQuoted(db: Db, quotedExternalId: string): Promise<Quoted | null> {
  const raw = (await db.query(
    `SELECT id, sender_name, body FROM raw_messages
      WHERE source = 'whatsapp' AND (external_id = $1 OR reply_meta->>'confirm_message_id' = $1)
      ORDER BY received_at LIMIT 1`,
    [quotedExternalId],
  )).rows[0];
  if (!raw) return null;
  const { rows } = await db.query(
    `SELECT DISTINCT t.id, t.title, t.details, t.status::text AS status, t.priority::text AS priority, t.area, t.due_at,
            t.owner_id, o.name AS owner_name, o.whatsapp_number AS owner_phone, t.waiting_on_id, t.created_at
       FROM task_sources ts JOIN tasks t ON t.id = ts.task_id LEFT JOIN people o ON o.id = t.owner_id
      WHERE ts.raw_message_id = $1 AND t.status <> 'dismissed'
      ORDER BY t.created_at LIMIT 10`,
    [raw.id],
  );
  if (!rows.length) return null;
  return { original: { senderName: raw.sender_name, body: raw.body }, tasks: rows as QuotedTask[] };
}

export interface ReplySender {
  fromMe: boolean;
  phone: string | null;
}

/** Who wrote the reply, from what the bridge or the bot stored with it. */
export function replySender(meta: Record<string, any> | null | undefined): ReplySender {
  const m = meta ?? {};
  if (m.via === "bridge") return { fromMe: m.from_me === true, phone: digits(m.sender_phone) };
  return { fromMe: m.capture === true, phone: digits(m.from) };
}

const digits = (v: unknown): string | null => (typeof v === "string" && v.replace(/\D/g, "") ? v.replace(/\D/g, "") : null);

/** Only the founder and the person the task is assigned to may change it by replying. */
export function canChange(task: { owner_phone: string | null }, sender: ReplySender): boolean {
  if (sender.fromMe) return true;
  const owner = digits(task.owner_phone);
  return !!sender.phone && !!owner && owner === sender.phone;
}

export interface Changes {
  status?: string;
  due_at?: Date;
  owner_id?: string;
  waiting_on_id?: string;
  priority?: string;
}

/**
 * Turns the model's reading into the fields that really change. Names that match
 * nobody, unreadable dates and values the task already has are dropped.
 */
export function planChanges(
  task: QuotedTask,
  u: ReplyUpdate | undefined,
  h: { fromMe: boolean; meId: string | null; resolve: (name: string | null) => string | null; parseDue: (due: string | null) => Date | null },
): Changes {
  const c: Changes = {};
  if (u) {
    if (u.status && u.status !== task.status) c.status = u.status;
    const due = h.parseDue(u.due);
    if (due && due.getTime() !== (task.due_at ? new Date(task.due_at).getTime() : NaN)) c.due_at = due;
    const owner = h.resolve(u.owner);
    // Personal tasks stay with the founder.
    if (owner && owner !== task.owner_id && (task.area !== "personal" || owner === h.meId)) c.owner_id = owner;
    const waiting = h.resolve(u.waiting_on);
    if (waiting && waiting !== task.waiting_on_id) c.waiting_on_id = waiting;
    if (u.priority && u.priority !== task.priority) c.priority = u.priority;
  }
  // The founder acting on a suggestion accepts it.
  if (h.fromMe && task.status === "suggested" && !c.status && Object.keys(c).length) c.status = "todo";
  return c;
}

const MAX_DETAILS = 4000;
const MAX_NOTE = 500;

/** Task details with the reply added at the end as a dated note. */
export function withNote(details: string | null, who: string, when: Date, timeZone: string, text: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(when);
  const body = text.replace(/\s+/g, " ").trim();
  const note = `${who}, ${day} (WhatsApp reply): ${body.length > MAX_NOTE ? body.slice(0, MAX_NOTE - 1) + "…" : body}`;
  const out = details?.trim() ? `${details.trim()}\n\n${note}` : note;
  // Keep the newest notes when a task collects many.
  return out.length > MAX_DETAILS ? "…" + out.slice(out.length - MAX_DETAILS + 1) : out;
}

const STATUS_WORDS: Record<string, string> = { todo: "to do", in_progress: "in progress", waiting: "waiting", done: "done", suggested: "suggested" };

/** "done, due 2 Jan, 6:00 pm" for the confirmation sent back on WhatsApp. */
export function describeChanges(c: Changes, names: (id: string) => string | null, timeZone: string): string {
  const parts: string[] = [];
  if (c.status) parts.push(STATUS_WORDS[c.status] ?? c.status);
  if (c.due_at) parts.push(`due ${new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(c.due_at)}`);
  if (c.owner_id) parts.push(`assigned to ${names(c.owner_id) ?? "someone"}`);
  if (c.waiting_on_id) parts.push(`waiting on ${names(c.waiting_on_id) ?? "someone"}`);
  if (c.priority) parts.push(`${c.priority} priority`);
  return parts.length ? parts.join(", ") : "note added";
}

/**
 * Writes one reply onto one task: field changes, the note, history and the link
 * that lets a reply to this reply find the task. Returns false if this reply was
 * already applied to the task (a retry), so nothing is written twice.
 */
export async function applyToTask(
  db: Db,
  workspaceId: string,
  rawMessageId: string,
  task: QuotedTask,
  changes: Changes,
  note: { who: string; when: Date; timeZone: string; text: string },
): Promise<boolean> {
  // Linked as a follow-up (is_duplicate), so the origin message stays the one replies in the app go to.
  const link = await db.query(
    `INSERT INTO task_sources (task_id, raw_message_id, workspace_id, is_duplicate) VALUES ($1, $2, $3, true)
     ON CONFLICT DO NOTHING RETURNING task_id`,
    [task.id, rawMessageId, workspaceId],
  );
  if (!link.rowCount) return false;

  const sets: string[] = [];
  const vals: unknown[] = [task.id];
  const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  // Read the details again under this transaction's lock: another reply may have just added its note.
  const current = (await db.query(`SELECT details FROM tasks WHERE id = $1 FOR UPDATE`, [task.id])).rows[0];
  set("details", withNote(current?.details ?? null, note.who, note.when, note.timeZone, note.text));
  if (changes.status) {
    set("status", changes.status);
    sets.push(changes.status === "done" ? "completed_at = now()" : "completed_at = NULL");
  }
  if (changes.due_at) set("due_at", changes.due_at);
  if (changes.owner_id) set("owner_id", changes.owner_id);
  if (changes.waiting_on_id) set("waiting_on_id", changes.waiting_on_id);
  if (changes.priority) set("priority", changes.priority);
  await db.query(`UPDATE tasks SET ${sets.join(", ")} WHERE id = $1`, vals);
  await db.query(`INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'reply_update', $3)`, [
    workspaceId, task.id, { raw_message_id: rawMessageId, source: "whatsapp", from: note.who, changes },
  ]);
  return true;
}

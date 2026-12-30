import { extractTasks, filterMessage, findDuplicate, interpretReply, ModelRefusalError, type ExtractedTask, type InboundMessage, type WorkspaceContext } from "@ftm/ai";
import { withWorkspace, type Db } from "@ftm/db";
import { getConnection, sendWhatsAppText, type WhatsAppCredentials } from "@ftm/integrations";
import { applyToTask, canChange, describeChanges, findQuoted, planChanges, replySender, type Changes } from "./replies.js";

/** Tasks the model is less sure about wait in the Suggested inbox for one-tap review. */
const AUTO_ACCEPT_CONFIDENCE = 0.75;
/** Trigram similarity needed before asking the model whether two tasks are the same. */
const DUPLICATE_SIMILARITY = 0.35;

/**
 * Raw message -> noise filter -> task extraction -> duplicate check -> tasks.
 * Idempotent: a message that is no longer `pending` is skipped.
 */
export async function processRawMessage(workspaceId: string, rawMessageId: string): Promise<void> {
  const loaded = await withWorkspace(workspaceId, async (db) => {
    const { rows } = await db.query(
      `SELECT id, source, sender, sender_name, subject, body, permalink, received_at, reply_meta
         FROM raw_messages WHERE id = $1 AND status = 'pending'`,
      [rawMessageId],
    );
    return rows[0] ? { row: rows[0], ctx: await loadContext(db, workspaceId) } : null;
  });
  if (!loaded) return;
  const { row, ctx } = loaded;

  const msg: InboundMessage = {
    source: row.source,
    sender: row.sender,
    senderName: row.sender_name,
    subject: row.subject,
    body: row.body,
    receivedAt: new Date(row.received_at),
  };

  try {
    // A WhatsApp reply to a message that created a task updates that task instead of making a new one.
    const reply = await applyReply(workspaceId, rawMessageId, row, msg, ctx);
    if (reply?.done) {
      if (row.reply_meta?.capture === true && reply.updated.length) await confirmOnWhatsApp(workspaceId, rawMessageId, row.reply_meta, [], reply.updated);
      return;
    }

    // Quick captures (in the app, or the founder messaging the bot) are intentional: skip the noise filter.
    // So is a reply that also asks for something new.
    const isCapture = msg.source === "capture" || row.reply_meta?.capture === true;
    if (!isCapture && !reply) {
      const verdict = await filterMessage(msg, ctx.ai);
      if (!verdict.actionable) {
        await withWorkspace(workspaceId, (db) =>
          db.query(`UPDATE raw_messages SET status = 'filtered', filter_reason = $2 WHERE id = $1`, [
            rawMessageId,
            `${verdict.category}: ${verdict.reason}`,
          ]),
        );
        return;
      }
    }

    const extracted = (await extractTasks(msg, ctx.ai)).map(cleanTask).filter((t) => t.title);
    const added: string[] = [];

    // All model calls first, then one transaction for every write. A retry after a
    // crash then starts from a clean slate instead of adding the same tasks twice.
    const plans: { t: ExtractedTask; ownerId: string | null; waitingOnId: string | null; duplicateOf: string | null }[] = [];
    for (const t of extracted) {
      // Personal tasks always belong to the founder.
      const ownerId = t.area === "personal" ? ctx.meId : resolvePerson(ctx, t.owner);
      const waitingOnId = resolvePerson(ctx, t.waiting_on);

      // Duplicate detection: cheap trigram search, then a model check on the closest few.
      const candidates = await withWorkspace(workspaceId, async (db) => {
        const { rows } = await db.query(
          `SELECT id, title, details FROM tasks
            WHERE status NOT IN ('done', 'dismissed')
              AND created_at > now() - interval '30 days'
              AND similarity(title, $1) > $2
            ORDER BY similarity(title, $1) DESC LIMIT 5`,
          [t.title, DUPLICATE_SIMILARITY],
        );
        return rows as { id: string; title: string; details: string | null }[];
      });
      const duplicateOf = candidates.length ? await findDuplicate({ title: t.title, details: t.details }, candidates) : null;
      plans.push({ t, ownerId, waitingOnId, duplicateOf });
    }

    const processed = await withWorkspace(workspaceId, async (db) => {
      // Another worker may have finished this message meanwhile: lock it and check.
      const still = await db.query(`SELECT 1 FROM raw_messages WHERE id = $1 AND status = 'pending' FOR UPDATE`, [rawMessageId]);
      if (!still.rowCount) return false;
      for (const { t, ownerId, waitingOnId, duplicateOf } of plans) {
        if (duplicateOf) {
          await db.query(
            `INSERT INTO task_sources (task_id, raw_message_id, workspace_id, is_duplicate)
             VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING`,
            [duplicateOf, rawMessageId, workspaceId],
          );
          await db.query(
            `INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'duplicate_merged', $3)`,
            [workspaceId, duplicateOf, { raw_message_id: rawMessageId, source: msg.source }],
          );
          continue;
        }
        // Assigning to someone else needs the founder's OK unless auto-assign is on.
        const needsReview =
          t.confidence < AUTO_ACCEPT_CONFIDENCE || (ownerId !== null && ownerId !== ctx.meId && !ctx.autoAssign);
        const { rows } = await db.query(
          `INSERT INTO tasks (workspace_id, title, details, owner_id, waiting_on_id, source, source_link,
                              due_at, priority, status, tags, confidence, area)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
          [
            workspaceId, t.title, t.details, ownerId ?? ctx.meId, waitingOnId, msg.source, row.permalink,
            parseDue(t.due, ctx.ai.timezone), t.priority, needsReview ? "suggested" : "todo", t.tags, t.confidence, t.area,
          ],
        );
        const taskId = rows[0].id;
        added.push(needsReview ? `${t.title} (waiting for your OK)` : t.title);
        await db.query(`INSERT INTO task_sources (task_id, raw_message_id, workspace_id) VALUES ($1, $2, $3)`, [
          taskId, rawMessageId, workspaceId,
        ]);
        await db.query(`INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'created', $3)`, [
          workspaceId, taskId, { source: msg.source },
        ]);
      }
      await db.query(`UPDATE raw_messages SET status = 'processed' WHERE id = $1`, [rawMessageId]);
      return true;
    });
    if (!processed) return;
    if (row.reply_meta?.capture === true && msg.source === "whatsapp") await confirmOnWhatsApp(workspaceId, rawMessageId, row.reply_meta, added, reply?.updated ?? []);
  } catch (err) {
    if (err instanceof ModelRefusalError) {
      await withWorkspace(workspaceId, (db) =>
        db.query(`UPDATE raw_messages SET status = 'error', filter_reason = 'model declined' WHERE id = $1`, [rawMessageId]),
      );
      return;
    }
    throw err; // BullMQ retries with backoff
  }
}

interface LoadedContext {
  ai: WorkspaceContext;
  meId: string | null;
  autoAssign: boolean;
  people: { id: string; name: string }[];
}

async function loadContext(db: Db, workspaceId: string): Promise<LoadedContext> {
  const ws = await db.query(`SELECT timezone, auto_assign FROM workspaces WHERE id = $1`, [workspaceId]);
  const { rows: people } = await db.query(`SELECT id, name, is_me FROM people ORDER BY name`);
  const me = people.find((p) => p.is_me);
  return {
    ai: {
      ownerName: me?.name ?? "the founder",
      timezone: ws.rows[0]?.timezone ?? "UTC",
      team: people.filter((p) => !p.is_me).map((p) => ({ name: p.name })),
    },
    meId: me?.id ?? null,
    autoAssign: ws.rows[0]?.auto_assign ?? false,
    people,
  };
}

/** Keeps whatever the model returns inside sane bounds before it reaches the database. */
export function cleanTask(t: ExtractedTask): ExtractedTask {
  const oneLine = (v: string) => v.replace(/\s+/g, " ").trim();
  return {
    ...t,
    title: oneLine(t.title ?? "").slice(0, 200),
    details: t.details ? t.details.trim().slice(0, 4000) || null : null,
    confidence: Number.isFinite(t.confidence) ? Math.min(1, Math.max(0, t.confidence)) : 0,
    tags: [...new Set((t.tags ?? []).map((x) => oneLine(x).toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, 3),
  };
}

/**
 * Matches the model's name to a person: exact full name first, then a first name
 * or nickname that fits exactly one person. Never guesses between two people.
 */
export function resolvePerson(ctx: { meId: string | null; people: { id: string; name: string; is_me?: boolean }[] }, name: string | null): string | null {
  if (!name) return null;
  const n = name.trim().toLowerCase().replace(/^@/, "");
  if (!n) return null;
  if (n === "me" || n === "myself" || n === "i") return ctx.meId;
  const exact = ctx.people.filter((p) => p.name.trim().toLowerCase() === n);
  if (exact.length === 1) return exact[0].id;
  if (exact.length > 1) return null;
  const first = ctx.people.filter((p) => p.name.trim().toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0]);
  return first.length === 1 ? first[0].id : null;
}

/**
 * The model gives dates in the workspace's time zone. A bare date means end of
 * that working day (18:00 local); a datetime without an offset is local time.
 */
export function parseDue(due: string | null, timeZone: string): Date | null {
  if (!due) return null;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(due)) {
    const d = new Date(due);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = due.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return null;
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4] ?? "18", m[5] ?? "00"].map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(guess);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null; // e.g. 31 June
  return new Date(guess - tzOffsetMs(guess, timeZone));
}

function tzOffsetMs(utcMs: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - utcMs;
}

/**
 * The WhatsApp side of processRawMessage: when the message quotes one that created
 * tasks, the founder's and the task owner's replies change those tasks, and anyone
 * else's reply is kept on them as a note. Returns null when this is not such a
 * reply; `done: false` when the reply also asks for new work, so extraction still runs.
 */
async function applyReply(
  workspaceId: string,
  rawMessageId: string,
  row: any,
  msg: InboundMessage,
  ctx: LoadedContext,
): Promise<{ done: boolean; updated: string[] } | null> {
  const quotedId = row.reply_meta?.quoted_external_id;
  if (msg.source !== "whatsapp" || typeof quotedId !== "string" || !quotedId) return null;
  const quoted = await withWorkspace(workspaceId, (db) => findQuoted(db, quotedId));
  if (!quoted) return null;

  const sender = replySender(row.reply_meta);
  const allowed = quoted.tasks.filter((t) => canChange(t, sender));
  // Only replies from people allowed to change a task are read for changes.
  const reading = allowed.length
    ? await interpretReply(
        msg,
        quoted.original,
        allowed.map((t) => ({
          id: t.id, title: t.title, details: t.details, status: t.status, owner: t.owner_name,
          due: t.due_at ? new Date(t.due_at).toISOString() : null, priority: t.priority,
        })),
        ctx.ai,
      )
    : { updates: [], new_work: false };

  const tz = ctx.ai.timezone;
  const plans = quoted.tasks.map((task) => ({
    task,
    changes: allowed.includes(task)
      ? planChanges(task, reading.updates.find((u) => u.task_id === task.id), {
          fromMe: sender.fromMe, meId: ctx.meId, resolve: (n) => resolvePerson(ctx, n), parseDue: (d) => parseDue(d, tz),
        })
      : ({} as Changes),
  }));
  const who = sender.fromMe ? ctx.ai.ownerName : (msg.senderName || msg.sender || "Someone");
  const nameOf = (id: string) => ctx.people.find((p) => p.id === id)?.name ?? null;
  const done = !reading.new_work;

  const updated = await withWorkspace(workspaceId, async (db) => {
    // Another worker may have finished this message meanwhile: lock it and check.
    const still = await db.query(`SELECT 1 FROM raw_messages WHERE id = $1 AND status = 'pending' FOR UPDATE`, [rawMessageId]);
    if (!still.rowCount) return null;
    const lines: string[] = [];
    for (const { task, changes } of plans) {
      await applyToTask(db, workspaceId, rawMessageId, task, changes, { who, when: msg.receivedAt, timeZone: tz, text: msg.body });
      lines.push(`${task.title}: ${describeChanges(changes, nameOf, tz)}`);
    }
    if (done) await db.query(`UPDATE raw_messages SET status = 'processed' WHERE id = $1`, [rawMessageId]);
    return lines;
  });
  if (!updated) return { done: true, updated: [] };
  return { done, updated };
}

async function confirmOnWhatsApp(workspaceId: string, rawMessageId: string, meta: any, added: string[], updated: string[] = []): Promise<void> {
  if (!meta?.phone_number_id || !meta?.from) return;
  const conn = await withWorkspace(workspaceId, (db) => getConnection<WhatsAppCredentials>(db, "whatsapp", meta.phone_number_id));
  if (!conn) return;
  const bullets = (title: string, items: string[]) => (items.length ? `${title}\n${items.map((t) => `• ${t}`).join("\n")}` : null);
  const text = [bullets("Updated:", updated), bullets("Added:", added)].filter(Boolean).join("\n\n")
    || "I didn't find a task in that. Try something like: call Mom at 7 pm.";
  const sentId = await sendWhatsAppText(conn.credentials, meta.from, text, meta.message_id);
  // Replying to this confirmation should reach the same task(s) as replying to the message itself.
  await withWorkspace(workspaceId, (db) =>
    db.query(`UPDATE raw_messages SET reply_meta = reply_meta || $2 WHERE id = $1`, [rawMessageId, { confirm_message_id: sentId }]),
  );
}

import { extractTasks, filterMessage, findDuplicate, ModelRefusalError, type InboundMessage, type WorkspaceContext } from "@ftm/ai";
import { withWorkspace, type Db } from "@ftm/db";
import { getConnection, sendWhatsAppText, type WhatsAppCredentials } from "@ftm/integrations";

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
    // Quick captures (in the app, or the founder messaging the bot) are intentional: skip the noise filter.
    const isCapture = msg.source === "capture" || row.reply_meta?.capture === true;
    if (!isCapture) {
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

    const extracted = await extractTasks(msg, ctx.ai);
    const added: string[] = [];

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
      const duplicateOf = await findDuplicate({ title: t.title, details: t.details }, candidates);

      await withWorkspace(workspaceId, async (db) => {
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
          return;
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
      });
    }

    await withWorkspace(workspaceId, (db) =>
      db.query(`UPDATE raw_messages SET status = 'processed' WHERE id = $1`, [rawMessageId]),
    );
    if (isCapture && msg.source === "whatsapp") await confirmOnWhatsApp(workspaceId, row.reply_meta, added);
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

function resolvePerson(ctx: LoadedContext, name: string | null): string | null {
  if (!name) return null;
  if (name.toLowerCase() === "me") return ctx.meId;
  const n = name.trim().toLowerCase();
  return ctx.people.find((p) => p.name.toLowerCase() === n)?.id ?? null;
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

async function confirmOnWhatsApp(workspaceId: string, meta: any, added: string[]): Promise<void> {
  const conn = await withWorkspace(workspaceId, (db) => getConnection<WhatsAppCredentials>(db, "whatsapp", meta.phone_number_id));
  if (!conn) return;
  const text = added.length ? `Added:\n${added.map((t) => `• ${t}`).join("\n")}` : "I didn't find a task in that. Try something like: call Mom at 7 pm.";
  await sendWhatsAppText(conn.credentials, meta.from, text, meta.message_id);
}

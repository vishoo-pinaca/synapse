import { answerQuestion } from "@ftm/ai";
import { withWorkspace } from "@ftm/db";
import {
  getConnection, inboundQueue, insertRawMessage, sendWhatsAppText, type WhatsAppCredentials, type WhatsAppJob,
} from "@ftm/integrations";
import { findQuoted } from "./replies.js";

/**
 * A WhatsApp message to the bot number. From the founder it is a command:
 * a question gets an answer, anything else (typed or forwarded) becomes a
 * task. From anyone else it goes through the normal pipeline.
 */
export async function handleWhatsApp(job: WhatsAppJob): Promise<void> {
  const m = job.message;
  const ws = job.workspaceId;
  const conn = await withWorkspace(ws, (db) => getConnection<WhatsAppCredentials>(db, "whatsapp", m.phoneNumberId));
  if (!conn) return;

  const me = await withWorkspace(ws, async (db) =>
    (await db.query(`SELECT id, name, whatsapp_number FROM people WHERE is_me`)).rows[0] as { id: string; name: string; whatsapp_number: string | null } | undefined,
  );
  const fromFounder = !!me?.whatsapp_number && me.whatsapp_number.replace(/\D/g, "") === m.from;

  if (!m.text) {
    if (fromFounder) await sendWhatsAppText(conn.credentials, m.from, "I can read text messages for now. Voice notes are coming soon.", m.messageId);
    return;
  }

  // A reply to a message that created a task updates that task, even when phrased as a question ("can we do Friday?").
  const quotesTask = !!m.contextMessageId && !!(await withWorkspace(ws, (db) => findQuoted(db, m.contextMessageId!)));

  if (fromFounder && !m.forwarded && !quotesTask && isQuestion(m.text)) {
    const { tasks, tz } = await withWorkspace(ws, async (db) => ({
      tz: (await db.query(`SELECT timezone FROM workspaces WHERE id = $1`, [ws])).rows[0].timezone as string,
      tasks: (await db.query(
        `SELECT t.id, t.title, t.status, o.name AS owner, w.name AS waiting_on, t.due_at::text AS due, t.area, t.priority, t.source
           FROM tasks t LEFT JOIN people o ON o.id = t.owner_id LEFT JOIN people w ON w.id = t.waiting_on_id
          WHERE t.status <> 'dismissed' AND (t.status <> 'done' OR t.completed_at > now() - interval '14 days')
          ORDER BY t.updated_at DESC LIMIT 200`,
      )).rows,
    }));
    const a = await answerQuestion(m.text, { ownerName: me!.name, timezone: tz, now: new Date() }, tasks);
    const lines = a.task_ids.slice(0, 8).map((id) => `• ${tasks.find((t) => t.id === id)!.title}`);
    await sendWhatsAppText(conn.credentials, m.from, [a.answer, ...lines].join("\n"), m.messageId);
    return;
  }

  const rawId = await withWorkspace(ws, (db) =>
    insertRawMessage(db, ws, {
      source: "whatsapp",
      externalId: m.messageId,
      sender: m.from,
      senderName: m.fromName,
      subject: fromFounder ? (m.forwarded ? "Forwarded by you" : "Note to self") : "WhatsApp message",
      body: m.text!,
      receivedAt: m.timestamp,
      // capture: the founder sent it on purpose, so skip the noise filter and confirm back.
      replyMeta: {
        phone_number_id: m.phoneNumberId, from: m.from, message_id: m.messageId, capture: fromFounder,
        ...(m.contextMessageId ? { quoted_external_id: m.contextMessageId } : {}),
      },
    }),
  );
  if (rawId) await inboundQueue().add("whatsapp", { workspaceId: ws, rawMessageId: rawId }, { jobId: rawId });
}

export function isQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  return t.endsWith("?") || /^(what|who|which|when|how many|show|list|any)\b/.test(t);
}

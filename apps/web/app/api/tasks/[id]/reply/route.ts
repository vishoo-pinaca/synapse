import { sendReply } from "@ftm/integrations";
import { authed, bad } from "../../../../../lib/api";

// Reply on the channel the task came from, in the same thread.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { text } = await req.json();
  if (typeof text !== "string" || !text.trim()) return bad("Write a reply first");
  return authed(async (db, s) => {
    const { rows } = await db.query(
      `SELECT r.source, r.sender, r.subject, r.reply_meta FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
        WHERE ts.task_id = $1 AND NOT ts.is_duplicate AND r.source IN ('gmail', 'slack', 'whatsapp') LIMIT 1`,
      [id],
    );
    if (!rows[0]) return bad("This task has no message to reply to");
    await sendReply(s.workspaceId, rows[0], text.trim());
    await db.query(`INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'replied', $3)`, [
      s.workspaceId, id, { source: rows[0].source, chars: text.length },
    ]);
    return Response.json({ ok: true, channel: rows[0].source });
  });
}

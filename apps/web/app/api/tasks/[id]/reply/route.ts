import { formatAddress, replyAllRecipients, sendReply } from "@ftm/integrations";
import { authed, bad, readJson } from "../../../../../lib/api";

// Reply on the channel the task came from, in the same thread.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { text } = await readJson(req);
  if (typeof text !== "string" || !text.trim()) return bad("Write a reply first");
  return authed(async (db, s) => {
    const { rows } = await db.query(
      `SELECT r.source, r.sender, r.subject, r.reply_meta FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
        WHERE ts.task_id = $1 AND NOT ts.is_duplicate AND r.source IN ('gmail', 'slack', 'whatsapp') LIMIT 1`,
      [id],
    );
    if (!rows[0]) return bad("This task has no message to reply to");
    if (rows[0].reply_meta?.via === "bridge") return bad("Reply to this one yourself in WhatsApp");
    await sendReply(s.workspaceId, rows[0], text.trim());
    await db.query(`INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'replied', $3)`, [
      s.workspaceId, id, { source: rows[0].source, chars: text.length },
    ]);
    return Response.json({ ok: true, channel: rows[0].source });
  });
}

// Where a reply would go, shown before sending.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return authed(async (db) => {
    const { rows } = await db.query(
      `SELECT r.source, r.sender, r.sender_name, r.reply_meta FROM task_sources ts JOIN raw_messages r ON r.id = ts.raw_message_id
        WHERE ts.task_id = $1 AND NOT ts.is_duplicate AND r.source IN ('gmail', 'slack', 'whatsapp') LIMIT 1`,
      [id],
    );
    const r = rows[0];
    if (!r || r.reply_meta?.via === "bridge") return Response.json({ channel: null });
    const m = r.reply_meta ?? {};
    if (r.source === "gmail") {
      const { to, cc } = replyAllRecipients({ from: m.from ?? r.sender, reply_to: m.reply_to, to_list: m.to_list, cc_list: m.cc_list }, [m.account ?? ""]);
      return Response.json({ channel: "gmail", where: `Reply all, in the same email thread, from ${m.account}`, to: to.map(formatAddress), cc: cc.map(formatAddress) });
    }
    if (r.source === "slack") {
      const where = m.place === "dm" ? `Slack DM with ${r.sender_name ?? "them"}` : m.place === "group_dm" ? "the same Slack group DM" : `Slack #${m.channel_name ?? "channel"}`;
      return Response.json({ channel: "slack", where: `${where}${m.thread_ts ? ", in the same thread" : ""}, as you` });
    }
    return Response.json({ channel: "whatsapp", where: `WhatsApp to +${m.from}, as a reply to their message` });
  });
}

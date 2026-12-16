import { draftReply } from "@ftm/ai";
import { authed, readJson } from "../../../../../lib/api";

// The AI can take minutes when it is busy; hosted servers (Vercel) stop requests sooner by default.
export const maxDuration = 300;

// Claude drafts a reply; nothing is sent until the user presses Send.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const b = await readJson(req);
  const instruction = typeof b.instruction === "string" ? b.instruction.slice(0, 1000) : null;
  return authed(async (db) => {
    const { rows } = await db.query(
      `SELECT t.title, r.source, r.sender, r.sender_name, r.subject, r.body, r.received_at,
              (SELECT name FROM people WHERE is_me LIMIT 1) AS me
         FROM tasks t JOIN task_sources ts ON ts.task_id = t.id AND NOT ts.is_duplicate JOIN raw_messages r ON r.id = ts.raw_message_id
        WHERE t.id = $1 AND r.source IN ('gmail', 'slack', 'whatsapp') LIMIT 1`,
      [id],
    );
    const r = rows[0];
    if (!r) return Response.json({ error: "Nothing to reply to" }, { status: 400 });
    const draft = await draftReply({
      msg: { source: r.source, sender: r.sender, senderName: r.sender_name, subject: r.subject, body: r.body, receivedAt: new Date(r.received_at) },
      taskTitle: r.title,
      ownerName: r.me ?? "the founder",
      instruction,
    });
    return Response.json({ draft });
  });
}

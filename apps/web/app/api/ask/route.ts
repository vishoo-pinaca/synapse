import { answerQuestion } from "@ftm/ai";
import { authed, bad, readJson } from "../../../lib/api";

// The AI can take minutes when it is busy; hosted servers (Vercel) stop requests sooner by default.
export const maxDuration = 300;

// "What's pending with Rahul?" answered from the task list.
export async function POST(req: Request) {
  const { question } = await readJson(req);
  if (typeof question !== "string" || !question.trim()) return bad("Ask a question first");
  if (question.length > 1000) return bad("Keep the question under 1,000 characters");
  return authed(async (db, s) => {
    const { rows: tasks } = await db.query(
      `SELECT t.id, t.title, t.status, o.name AS owner, w.name AS waiting_on, t.due_at::text AS due, t.area, t.priority, t.source
         FROM tasks t LEFT JOIN people o ON o.id = t.owner_id LEFT JOIN people w ON w.id = t.waiting_on_id
        WHERE t.status <> 'dismissed' AND (t.status <> 'done' OR t.completed_at > now() - interval '14 days')
        ORDER BY t.updated_at DESC LIMIT 200`,
    );
    const { rows } = await db.query(`SELECT (SELECT name FROM people WHERE is_me LIMIT 1) AS me, timezone FROM workspaces WHERE id = $1`, [s.workspaceId]);
    const answer = await answerQuestion(question.trim(), { ownerName: rows[0].me ?? "the founder", timezone: rows[0].timezone, now: new Date() }, tasks);
    return Response.json(answer);
  });
}

import { pool, withAssignee } from "@ftm/db";
import { bad, readJson } from "../../../lib/api";
import { getSession } from "../../../lib/session";

export const dynamic = "force-dynamic";

async function myEmail(): Promise<string | null> {
  const s = await getSession();
  if (!s) return null;
  return (await pool().query(`SELECT email FROM users WHERE id = $1`, [s.userId])).rows[0]?.email ?? null;
}

// Work other people assigned to me. Only the task itself: no source message,
// no other tasks, nothing personal. Enforced by row-level security.
export async function GET() {
  const email = await myEmail();
  if (!email) return Response.json({ error: "Sign in first" }, { status: 401 });
  const tasks = await withAssignee(email, async (db) =>
    (await db.query(
      `SELECT t.id, t.title, t.status, t.priority, t.due_at, t.source, w.name AS assigned_by
         FROM tasks t JOIN workspaces w ON w.id = t.workspace_id
        WHERE t.status <> 'done' OR t.completed_at > now() - interval '7 days'
        ORDER BY t.status = 'done', t.due_at NULLS LAST, t.created_at`,
    )).rows,
  );
  return Response.json({ tasks });
}

// The assignee can move their task along: to do, in progress, waiting, done.
export async function POST(req: Request) {
  const email = await myEmail();
  if (!email) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { id, status } = await readJson(req);
  if (typeof id !== "string" || !["todo", "in_progress", "waiting", "done"].includes(status)) return bad("id and status are required");
  const n = await withAssignee(email, async (db) =>
    (await db.query(
      `UPDATE tasks SET status = $2::task_status, completed_at = CASE WHEN $2::task_status = 'done' THEN now() ELSE NULL END, updated_at = now() WHERE id = $1`,
      [id, status],
    )).rowCount,
  );
  if (!n) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true });
}

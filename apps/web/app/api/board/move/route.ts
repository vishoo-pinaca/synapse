import { authed, bad, readJson } from "../../../../lib/api";

const COLUMNS = ["suggested", "todo", "in_progress", "waiting", "done"];

// A card was dropped on the board: new column and the column's new order.
export async function POST(req: Request) {
  const { id, status, order } = await readJson(req);
  if (typeof id !== "string" || !COLUMNS.includes(status) || !Array.isArray(order)) return bad("id, status and order are required");
  return authed(async (db, s) => {
    const { rows } = await db.query(`SELECT status FROM tasks WHERE id = $1`, [id]);
    if (!rows[0]) return Response.json({ error: "Not found" }, { status: 404 });
    if (rows[0].status !== status) {
      await db.query(
        `UPDATE tasks SET status = $2::task_status, completed_at = CASE WHEN $2::task_status = 'done' THEN now() ELSE NULL END WHERE id = $1`,
        [id, status],
      );
      await db.query(`INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'status', $3)`, [
        s.workspaceId, id, { from: rows[0].status, to: status },
      ]);
    }
    await db.query(
      `UPDATE tasks t SET board_rank = o.ord FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, ord) WHERE t.id = o.id`,
      [order.filter((x: unknown) => typeof x === "string")],
    );
    return Response.json({ ok: true });
  });
}

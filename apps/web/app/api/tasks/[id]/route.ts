import { authed, bad, readJson } from "../../../../lib/api";

const STATUSES = ["suggested", "todo", "in_progress", "waiting", "done", "dismissed"];
const PRIORITIES = ["urgent", "high", "medium", "low"];

// Edit a task: status, owner, priority, area, due date, title.
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const b = await readJson(req);
  return authed(async (db, s) => {
    const sets: string[] = [];
    const vals: unknown[] = [id];
    const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (b.status !== undefined) {
      if (!STATUSES.includes(b.status)) return bad("Unknown status");
      set("status", b.status);
      sets.push(b.status === "done" ? "completed_at = now()" : "completed_at = NULL");
    }
    if (b.priority !== undefined) { if (!PRIORITIES.includes(b.priority)) return bad("Unknown priority"); set("priority", b.priority); }
    if (b.area !== undefined) { if (!["work", "personal"].includes(b.area)) return bad("Unknown area"); set("area", b.area); }
    if (b.owner_id !== undefined) {
      if (b.owner_id !== null && !(await db.query(`SELECT 1 FROM people WHERE id = $1`, [b.owner_id])).rowCount) return bad("Unknown person");
      set("owner_id", b.owner_id);
    }
    if (b.due_at !== undefined) {
      if (b.due_at !== null && (typeof b.due_at !== "string" || Number.isNaN(Date.parse(b.due_at)))) return bad("That date does not look right");
      set("due_at", b.due_at);
    }
    if (b.title !== undefined) {
      const title = typeof b.title === "string" ? b.title.replace(/\s+/g, " ").trim() : "";
      if (!title) return bad("A task needs a title");
      if (title.length > 200) return bad("Keep the title under 200 characters");
      set("title", title);
    }
    if (!sets.length) return bad("Nothing to change");
    const { rowCount } = await db.query(`UPDATE tasks SET ${sets.join(", ")} WHERE id = $1`, vals);
    if (!rowCount) return Response.json({ error: "Not found" }, { status: 404 });
    await db.query(`INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'edited', $3)`, [s.workspaceId, id,
      Object.fromEntries(Object.entries(b).filter(([k]) => ["status", "priority", "area", "owner_id", "due_at", "title"].includes(k)))]);
    return Response.json({ ok: true });
  });
}

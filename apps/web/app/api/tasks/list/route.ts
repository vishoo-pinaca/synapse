import { ensureTodayList } from "@ftm/integrations";
import { authed, TASK_COLUMNS, TASK_FROM } from "../../../../lib/api";

export const dynamic = "force-dynamic";

// Everything the app needs in one call: today's ordered list, the board, people.
export async function GET() {
  return authed(async (db, s) => {
    const todayIds = await ensureTodayList(db, s.workspaceId);
    const { rows: tasks } = await db.query(
      `SELECT ${TASK_COLUMNS} ${TASK_FROM}
        WHERE t.status <> 'dismissed' AND (t.status <> 'done' OR t.completed_at > now() - interval '7 days')
        ORDER BY t.board_rank NULLS LAST, t.due_at NULLS LAST, t.created_at DESC`,
    );
    const { rows: people } = await db.query(`SELECT id, name, email, whatsapp_number, is_me, muted, kind FROM people ORDER BY is_me DESC, name`);
    const { rows: ws } = await db.query(`SELECT name, timezone, priority_model FROM workspaces WHERE id = $1`, [s.workspaceId]);
    const { rows: connections } = await db.query(
      `SELECT provider, account_ref, config->>'team_name' AS team_name, status FROM connections WHERE status IN ('active', 'reconnect') ORDER BY provider, created_at`,
    );
    return Response.json({
      todayIds, tasks, people, connections,
      workspace: { name: ws[0].name, timezone: ws[0].timezone, learnedFrom: ws[0].priority_model?.updates ?? 0 },
    });
  });
}

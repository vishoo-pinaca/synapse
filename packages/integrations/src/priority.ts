// Daily priority list: the user's exact order for today, plus a small ranking
// model that learns from every reorder. Runs on our server, no AI credits.
//
// The model scores a task as w · x, where x describes the task (due soon,
// priority, personal, source...). When the user drags task A above task B,
// that is a preference "A before B", and we nudge w towards it (pairwise
// logistic regression, one gradient step per preference).
import type { Db } from "@ftm/db";

export type Weights = Record<string, number>;

export const DEFAULT_WEIGHTS: Weights = {
  overdue: 3, due_today: 2, due_tomorrow: 1, due_later: 0, no_due: 0,
  p_urgent: 3, p_high: 2, p_medium: 1, p_low: 0,
  personal: 0, waiting: -1, owner_me: 0.5, age: 0.2,
  src_gmail: 0, src_slack: 0, src_whatsapp: 0, src_capture: 0, src_manual: 0,
};
const LEARNING_RATE = 0.3;

export interface RankableTask {
  id: string;
  due_at: Date | null;
  priority: string;
  area: string;
  source: string;
  status: string;
  owner_is_me: boolean;
  created_at: Date;
}

/** Calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function features(t: RankableTask, now: Date, timeZone: string): Record<string, number> {
  const x: Record<string, number> = {};
  const today = localDate(now, timeZone);
  const tomorrow = localDate(new Date(now.getTime() + 86_400_000), timeZone);
  if (!t.due_at) x.no_due = 1;
  else if (t.due_at < now && localDate(t.due_at, timeZone) < today) x.overdue = 1;
  else if (localDate(t.due_at, timeZone) <= today) x.due_today = 1;
  else if (localDate(t.due_at, timeZone) === tomorrow) x.due_tomorrow = 1;
  else x.due_later = 1;
  x[`p_${t.priority}`] = 1;
  if (t.area === "personal") x.personal = 1;
  if (t.status === "waiting") x.waiting = 1;
  if (t.owner_is_me) x.owner_me = 1;
  x[`src_${t.source}`] = 1;
  x.age = Math.min(1, (now.getTime() - t.created_at.getTime()) / (7 * 86_400_000));
  return x;
}

export function score(w: Weights, x: Record<string, number>): number {
  let s = 0;
  for (const [k, v] of Object.entries(x)) s += (w[k] ?? DEFAULT_WEIGHTS[k] ?? 0) * v;
  return s;
}

/** One gradient step for "preferred should rank above other". Returns new weights. */
export function learn(w: Weights, preferred: Record<string, number>, other: Record<string, number>): Weights {
  const diff: Record<string, number> = {};
  for (const k of new Set([...Object.keys(preferred), ...Object.keys(other)])) diff[k] = (preferred[k] ?? 0) - (other[k] ?? 0);
  const margin = score(w, diff);
  const step = LEARNING_RATE * (1 - 1 / (1 + Math.exp(-margin))); // large when the model disagreed
  const next = { ...DEFAULT_WEIGHTS, ...w };
  for (const [k, d] of Object.entries(diff)) if (d !== 0) next[k] = (next[k] ?? 0) + step * d;
  return next;
}

/** Tasks that passed each other when `movedId` went from its old to its new index. */
export function preferencesFromMove(oldOrder: string[], newOrder: string[], movedId: string): [string, string][] {
  const from = oldOrder.indexOf(movedId), to = newOrder.indexOf(movedId);
  if (from < 0 || to < 0 || from === to) return [];
  const others = newOrder.filter((id) => id !== movedId);
  const oldOthers = oldOrder.filter((id) => id !== movedId);
  const pairs: [string, string][] = [];
  if (to < from) {
    // Moved up: it is preferred over everything it jumped.
    for (const id of others.slice(to, from)) if (oldOthers.includes(id)) pairs.push([movedId, id]);
  } else {
    for (const id of others.slice(from, to)) if (oldOthers.includes(id)) pairs.push([id, movedId]);
  }
  return pairs;
}

// ---------------------------------------------------------------------------
// Database operations (call inside withWorkspace)
// ---------------------------------------------------------------------------

const CANDIDATES = `
  SELECT t.id, t.due_at, t.priority, t.area, t.source, t.status, t.created_at, t.day_rank, t.day_rank_date::text AS day_rank_date,
         COALESCE(p.is_me, true) AS owner_is_me
    FROM tasks t LEFT JOIN people p ON p.id = t.owner_id
   WHERE t.status IN ('todo', 'in_progress', 'waiting')
     AND (t.owner_id IS NULL OR p.is_me)`;

async function loadModel(db: Db, workspaceId: string): Promise<{ w: Weights; tz: string }> {
  const { rows } = await db.query(`SELECT priority_model, timezone FROM workspaces WHERE id = $1`, [workspaceId]);
  return { w: { ...DEFAULT_WEIGHTS, ...(rows[0]?.priority_model?.weights ?? {}) }, tz: rows[0]?.timezone ?? "UTC" };
}

/**
 * Makes sure today's list exists: tasks due by today, overdue, or urgent/high
 * priority join it, placed by the learned score among what is already ranked.
 * Tasks already ranked today keep the user's order. Returns ids in order.
 */
export async function ensureTodayList(db: Db, workspaceId: string, now = new Date()): Promise<string[]> {
  const { w, tz } = await loadModel(db, workspaceId);
  const today = localDate(now, tz);
  const { rows } = await db.query(CANDIDATES);
  const tasks = rows.map((r) => ({ ...r, due_at: r.due_at ? new Date(r.due_at) : null, created_at: new Date(r.created_at) }));
  const scoreOf = (t: RankableTask) => score(w, features(t, now, tz));

  const ranked = tasks
    .filter((t) => t.day_rank_date === today && t.day_rank !== null)
    .sort((a, b) => a.day_rank - b.day_rank);
  const rankedIds = new Set(ranked.map((t) => t.id));
  const joining = tasks
    // A task taken off today's list (rank cleared, date today) stays off until tomorrow.
    .filter((t) => !rankedIds.has(t.id) && t.day_rank_date !== today)
    .filter((t) => {
      const x = features(t, now, tz);
      return x.overdue || x.due_today || t.priority === "urgent" || t.priority === "high";
    })
    .sort((a, b) => scoreOf(b) - scoreOf(a));

  const list: { id: string; rank: number; s: number }[] = ranked.map((t) => ({ id: t.id, rank: t.day_rank, s: scoreOf(t) }));
  for (const t of joining) {
    const s = scoreOf(t);
    let i = list.findIndex((l) => s > l.s);
    if (i < 0) i = list.length;
    const before = i > 0 ? list[i - 1].rank : (list[0]?.rank ?? 1) - 1;
    const after = i < list.length ? list[i].rank : before + 2;
    const rank = (before + after) / 2;
    list.splice(i, 0, { id: t.id, rank, s });
    await db.query(`UPDATE tasks SET day_rank = $2, day_rank_date = $3 WHERE id = $1`, [t.id, rank, today]);
  }
  return list.map((l) => l.id);
}

/** Saves the user's new order for today and learns from the move. */
export async function reorderToday(db: Db, workspaceId: string, newOrder: string[], movedId: string, now = new Date()): Promise<void> {
  const { w, tz } = await loadModel(db, workspaceId);
  const today = localDate(now, tz);
  const oldOrder = await ensureTodayList(db, workspaceId, now);
  const { rows } = await db.query(CANDIDATES);
  const byId = new Map(rows.map((r) => [r.id, { ...r, due_at: r.due_at ? new Date(r.due_at) : null, created_at: new Date(r.created_at) }]));
  const order = newOrder.filter((id) => byId.has(id));

  let weights = w;
  for (const [a, b] of preferencesFromMove(oldOrder, order, movedId)) {
    weights = learn(weights, features(byId.get(a)!, now, tz), features(byId.get(b)!, now, tz));
  }
  for (let i = 0; i < order.length; i++) {
    await db.query(`UPDATE tasks SET day_rank = $2, day_rank_date = $3 WHERE id = $1`, [order[i], i + 1, today]);
  }
  // Anything dragged off today's list is marked as decided for today.
  const removed = oldOrder.filter((id) => !order.includes(id));
  if (removed.length) await db.query(`UPDATE tasks SET day_rank = NULL, day_rank_date = $2 WHERE id = ANY($1::uuid[])`, [removed, today]);
  await db.query(
    `UPDATE workspaces SET priority_model = jsonb_build_object('weights', $2::jsonb, 'updates', COALESCE((priority_model->>'updates')::int, 0) + 1) WHERE id = $1`,
    [workspaceId, JSON.stringify(weights)],
  );
  await db.query(`INSERT INTO task_events (workspace_id, task_id, kind, data) VALUES ($1, $2, 'reordered', $3)`, [
    workspaceId, movedId, { from: oldOrder.indexOf(movedId), to: order.indexOf(movedId) },
  ]);
}

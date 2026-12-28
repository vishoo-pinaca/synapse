"use client";
import { dayIn, isOverdue, PRIORITY_LABEL, SOURCE_LABEL, type Person, type Task } from "./model";
import type { Area, Due, Sort, UrlState } from "./useUrlState";

export type FilterState = Pick<UrlState, "area" | "source" | "priority" | "owner" | "due">;
const WEEK_MS = 7 * 86400000;
const PRIORITY_ORDER: Record<Task["priority"], number> = { urgent: 0, high: 1, medium: 2, low: 3 };

/** True when a task passes every filter that is switched on. */
export function matches(t: Task, f: FilterState, tz: string): boolean {
  if (f.area !== "all" && t.area !== f.area) return false;
  if (f.source && t.source !== f.source) return false;
  if (f.priority && t.priority !== f.priority) return false;
  if (f.owner === "me" && !(t.owner_is_me || !t.owner_id)) return false;
  if (f.owner && f.owner !== "me" && t.owner_id !== f.owner) return false;
  if (f.due === "none") return !t.due_at;
  if (f.due === "overdue") return isOverdue(t);
  if (f.due === "today") return !!t.due_at && dayIn(new Date(t.due_at), tz) === dayIn(new Date(), tz);
  if (f.due === "week") return !!t.due_at && !isOverdue(t) && new Date(t.due_at).getTime() <= Date.now() + WEEK_MS;
  return true;
}

export const filtersOn = (f: FilterState) => (f.area !== "all" ? 1 : 0) + [f.source, f.priority, f.owner, f.due].filter(Boolean).length;

const byDue = (a: Task, b: Task) => (a.due_at ?? "9").localeCompare(b.due_at ?? "9");

/** Order for lists that are not hand-ranked. Soonest due first unless told otherwise. */
export function sortTasks(tasks: Task[], sort: Sort): Task[] {
  const out = [...tasks];
  if (sort === "priority") return out.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || byDue(a, b));
  if (sort === "newest") return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return out.sort(byDue);
}

/** Sits beside "Up next", the one list it orders (Today and the board are hand-ranked). */
export function SortSelect({ sort, onChange }: { sort: Sort; onChange: (s: Sort) => void }) {
  return (
    <select className={`select mini ${sort ? "on" : ""}`} aria-label="Sort Up next" value={sort} onChange={(e) => onChange(e.target.value as Sort)}>
      <option value="">By due date</option>
      <option value="priority">By priority</option>
      <option value="newest">Newest first</option>
    </select>
  );
}

/** Work/personal switch and four filters. Each control shows its own current value, so nothing is hidden. */
export function Filters({ f, people, sources, hidden, onChange, onClear }: {
  f: FilterState; people: Person[]; sources: string[]; hidden: number;
  onChange: (patch: Partial<UrlState>) => void; onClear: () => void;
}) {
  const on = filtersOn(f);
  return (
    <div className="toolbar" role="group" aria-label="Filter tasks">
      <div className="seg" role="group" aria-label="Show">
        {(["all", "work", "personal"] as Area[]).map((a) => (
          <button key={a} aria-pressed={f.area === a} onClick={() => onChange({ area: a })}>{a === "all" ? "All" : a === "work" ? "Work" : "Personal"}</button>
        ))}
      </div>
      <select className={`select mini ${f.source ? "on" : ""}`} aria-label="Filter by source" value={f.source} onChange={(e) => onChange({ source: e.target.value })}>
        <option value="">Any source</option>
        {sources.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s] ?? s}</option>)}
      </select>
      <select className={`select mini ${f.priority ? "on" : ""}`} aria-label="Filter by priority" value={f.priority} onChange={(e) => onChange({ priority: e.target.value })}>
        <option value="">Any priority</option>
        {(Object.keys(PRIORITY_LABEL) as Task["priority"][]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
      </select>
      <select className={`select mini ${f.owner ? "on" : ""}`} aria-label="Filter by owner" value={f.owner} onChange={(e) => onChange({ owner: e.target.value })}>
        <option value="">Anyone</option>
        <option value="me">Mine</option>
        {people.filter((p) => !p.is_me).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select className={`select mini ${f.due ? "on" : ""}`} aria-label="Filter by due date" value={f.due} onChange={(e) => onChange({ due: e.target.value as Due })}>
        <option value="">Any due date</option>
        <option value="overdue">Overdue</option>
        <option value="today">Due today</option>
        <option value="week">Next 7 days</option>
        <option value="none">No due date</option>
      </select>
      {on > 0 && (
        <>
          <button className="btn small ghosty" onClick={onClear}>Clear filters</button>
          <span className="toolbar-note" role="status">{hidden === 0 ? "Nothing hidden" : `${hidden} hidden`}</span>
        </>
      )}
    </div>
  );
}

"use client";
import { Icon } from "./Icon";
import { MenuButton } from "./Menu";
import { fromLocalInput, PRIORITY_LABEL, toLocalInput, type Task } from "./model";

export interface CardMenuActions {
  tz: string;
  inToday: boolean;
  meId: string | null;
  onToggleToday: () => void;
  onPatch: (change: Partial<Task>, okText: string) => void;
  onDone: () => void;
}

const STATUSES: [Task["status"], string][] = [["todo", "To do"], ["in_progress", "In progress"], ["waiting", "Waiting"], ["done", "Done"]];

/** 6 pm on the day `days` from now, in the workspace time zone (6 pm is what a bare date means elsewhere in the app). */
function dueIn(days: number, tz: string): string | null {
  const day = toLocalInput(new Date(Date.now() + days * 86400000).toISOString(), tz).slice(0, 10);
  return fromLocalInput(`${day}T18:00`, tz);
}

/** The common edits, one tap from the card: today, due date, priority, status, owner. */
export function CardMenu({ t, tz, inToday, meId, onToggleToday, onPatch, onDone }: { t: Task } & CardMenuActions) {
  const open = ["todo", "in_progress", "waiting"].includes(t.status);
  return (
    <MenuButton label={`Actions for "${t.title}"`} className="icon-btn mini" width={308} button={<Icon name="more" size={18} />}>
      {(close) => {
        const run = (fn: () => void) => () => { close(); fn(); };
        return (
          <>
            {open && <button role="menuitem" className="menu-item" onClick={run(onToggleToday)}><Icon name="star" size={16} />{inToday ? "Remove from today" : "Add to today"}</button>}
            <div className="menu-label" id={`due-${t.id}`}>Due</div>
            <div className="menu-row" role="group" aria-labelledby={`due-${t.id}`}>
              <button role="menuitem" className="opt" onClick={run(() => onPatch({ due_at: dueIn(0, tz) }, "Due today"))}>Today</button>
              <button role="menuitem" className="opt" onClick={run(() => onPatch({ due_at: dueIn(1, tz) }, "Due tomorrow"))}>Tomorrow</button>
              <button role="menuitem" className="opt" onClick={run(() => onPatch({ due_at: dueIn(7, tz) }, "Due in a week"))}>Next week</button>
              <button role="menuitem" className="opt" disabled={!t.due_at} onClick={run(() => onPatch({ due_at: null }, "Due date removed"))}>None</button>
            </div>
            <div className="menu-label" id={`pri-${t.id}`}>Priority</div>
            <div className="menu-row" role="group" aria-labelledby={`pri-${t.id}`}>
              {(Object.keys(PRIORITY_LABEL) as Task["priority"][]).map((p) => (
                <button key={p} role="menuitemradio" aria-checked={t.priority === p} className="opt"
                  onClick={run(() => { if (t.priority !== p) onPatch({ priority: p }, `Priority: ${PRIORITY_LABEL[p]}`); })}>{PRIORITY_LABEL[p]}</button>
              ))}
            </div>
            {t.status !== "suggested" && (
              <>
                <div className="menu-label" id={`st-${t.id}`}>Status</div>
                <div className="menu-row" role="group" aria-labelledby={`st-${t.id}`}>
                  {STATUSES.map(([s, label]) => (
                    <button key={s} role="menuitemradio" aria-checked={t.status === s} className="opt"
                      onClick={run(() => { if (t.status === s) return; if (s === "done") onDone(); else onPatch({ status: s }, `Moved to ${label}`); })}>{label}</button>
                  ))}
                </div>
              </>
            )}
            {meId && t.owner_id && !t.owner_is_me && (
              <>
                <div className="menu-sep" role="separator" />
                <button role="menuitem" className="menu-item" onClick={run(() => onPatch({ owner_id: meId }, "Assigned to you"))}>Assign to me</button>
              </>
            )}
          </>
        );
      }}
    </MenuButton>
  );
}

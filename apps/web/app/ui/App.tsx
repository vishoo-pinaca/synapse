"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { placeAt, useDnd, withPlaceholder, type DropResult } from "./dnd";
import { TaskSheet } from "./TaskSheet";
import { CaptureBar, CaptureSheet } from "./Capture";
import { Icon } from "./Icon";
import { Apps } from "./Apps";
import { dueLabel, isOverdue, originLabel, type Data, type Person, type Task } from "./model";

type Tab = "today" | "board" | "inbox" | "ask" | "apps";
type Area = "all" | "work" | "personal";

const COLUMNS: { status: Task["status"]; label: string; color: string }[] = [
  { status: "suggested", label: "Suggested", color: "#B5560E" },
  { status: "todo", label: "To do", color: "#8A7468" },
  { status: "in_progress", label: "In progress", color: "#FF4D1F" },
  { status: "waiting", label: "Waiting", color: "#D69E2E" },
  { status: "done", label: "Done", color: "#2E7D4F" },
];

async function call(path: string, body?: unknown, method = body ? "POST" : "GET") {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

/** Puts `id` into `full` so that it lands at `index` among the `visible` subset. */
function insertRelative(full: string[], visible: string[], id: string, index: number): string[] {
  const vis = visible.filter((x) => x !== id);
  const rest = full.filter((x) => x !== id);
  const anchor = vis[index];
  const at = anchor ? rest.indexOf(anchor) : (vis.length ? rest.indexOf(vis[vis.length - 1]) + 1 : rest.length);
  rest.splice(at < 0 ? rest.length : at, 0, id);
  return rest;
}

export function App({ firstName, isAdmin }: { firstName: string; isAdmin: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<Tab>("today");
  const [area, setArea] = useState<Area>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);

  const say = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), undo ? 6000 : 3500);
  }, []);

  const [assigned, setAssigned] = useState<AssignedTask[]>([]);
  const firstLoad = useRef(true);
  const load = useCallback(async () => {
    try {
      const d: Data = await call("/api/tasks/list");
      setData(d);
      if (firstLoad.current) {
        firstLoad.current = false;
        const q = new URLSearchParams(window.location.search);
        if (q.get("connected") || q.get("error")) {
          setTab("apps");
          window.history.replaceState(null, "", "/");
          if (q.get("connected")) say("Connected");
          if (q.get("error")) say("That did not work. Please try again.");
        } else if (d.connections.length === 0 && d.tasks.length === 0) setTab("apps");
      }
      setAssigned((await call("/api/assigned")).tasks);
    } catch (e) { say((e as Error).message); }
  }, [say]);

  const dnd = useDnd((r) => void onDrop(r));
  const dragging = dnd.state !== null;

  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!busy.current && !document.hidden) void load(); }, 20000);
    const f = () => { if (!busy.current) void load(); };
    window.addEventListener("focus", f);
    return () => { clearInterval(t); window.removeEventListener("focus", f); };
  }, [load]);
  useEffect(() => { busy.current = dragging; }, [dragging]);

  const tz = data?.workspace.timezone ?? "Asia/Kolkata";
  const byId = useMemo(() => new Map((data?.tasks ?? []).map((t) => [t.id, t])), [data]);
  const inArea = useCallback((t: Task) => area === "all" || t.area === area, [area]);

  const todayAll = useMemo(() => (data?.todayIds ?? []).map((id) => byId.get(id)).filter((t): t is Task => !!t), [data, byId]);
  const today = todayAll.filter(inArea);
  const mineOpen = (data?.tasks ?? []).filter((t) => ["todo", "in_progress", "waiting"].includes(t.status) && (t.owner_is_me || !t.owner_id));
  const later = mineOpen.filter((t) => !data?.todayIds.includes(t.id) && inArea(t))
    .sort((a, b) => (a.due_at ?? "9").localeCompare(b.due_at ?? "9"));
  const delegated = (data?.tasks ?? []).filter((t) => t.owner_id && !t.owner_is_me && ["todo", "in_progress", "waiting"].includes(t.status) && inArea(t));
  const suggested = (data?.tasks ?? []).filter((t) => t.status === "suggested" && inArea(t));
  const overdue = mineOpen.filter((t) => isOverdue(t)).length;

  /** Optimistic local change, then the server call; reload on failure. */
  const mutate = useCallback(async (local: (d: Data) => Data, remote: () => Promise<unknown>, okText?: string, undo?: () => void) => {
    setData((d) => (d ? local(d) : d));
    try { await remote(); if (okText) say(okText, undo); } catch (e) { say((e as Error).message); await load(); }
  }, [load, say]);

  const patchTask = useCallback((id: string, change: Partial<Task>, okText?: string, undo?: () => void) =>
    mutate(
      (d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === id ? { ...t, ...change, ...(change.owner_id !== undefined ? ownerFields(d.people, change.owner_id) : {}) } : t)) }),
      () => call(`/api/tasks/${id}`, change, "PATCH"),
      okText, undo,
    ), [mutate]);

  const setToday = useCallback((order: string[], moved: string) =>
    mutate((d) => ({ ...d, todayIds: order }), () => call("/api/today/reorder", { order, moved })), [mutate]);

  const complete = useCallback((t: Task) => {
    const prev = t.status;
    void patchTask(t.id, { status: "done", completed_at: new Date().toISOString() }, `Done: ${t.title}`, () => void patchTask(t.id, { status: prev, completed_at: null }));
  }, [patchTask]);

  async function onDrop(r: DropResult) {
    if (!data) return;
    if (r.to === "today") {
      const order = insertRelative(data.todayIds, today.map((t) => t.id), r.id, r.index);
      if (order.join() === data.todayIds.join()) return;
      await setToday(order, r.id);
      if (r.from === "later") say("Added to today");
      return;
    }
    if (r.to === "later" && r.from === "today") {
      await setToday(data.todayIds.filter((x) => x !== r.id), r.id);
      say("Moved off today's list");
      return;
    }
    if (r.to.startsWith("col:")) {
      const status = r.to.slice(4) as Task["status"];
      const colAll = columnTasks(data.tasks, status, () => true);
      const colVisible = columnTasks(data.tasks, status, inArea);
      const order = insertRelative(colAll.map((t) => t.id), colVisible.map((t) => t.id), r.id, r.index);
      const rank = new Map(order.map((id, i) => [id, i + 1]));
      await mutate(
        (d) => ({ ...d, tasks: d.tasks.map((t) => (rank.has(t.id) ? { ...t, board_rank: rank.get(t.id)!, ...(t.id === r.id ? { status, completed_at: status === "done" ? new Date().toISOString() : null } : {}) } : t)) }),
        () => call("/api/board/move", { id: r.id, status, order }),
        r.from !== r.to ? `Moved to ${COLUMNS.find((c) => c.status === status)!.label}` : undefined,
      );
    }
  }

  const open = openId ? byId.get(openId) ?? null : null;
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(now));
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="app">
      <header className="top">
        <div className="top-inner">
          <div className="top-row">
            <div>
              <div className="date"><span className="brand">Syn<b>apse</b></span><span>{now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: tz })}</span></div>
              <h1>{greet}, {firstName}</h1>
              <div className="summary">
                {data ? `${todayAll.length} on today's list${overdue ? `, ${overdue} overdue` : ""}${suggested.length ? `, ${suggested.length} to review` : ""}` : "Loading…"}
              </div>
            </div>
            <div className="seg" role="group" aria-label="Show">
              {(["all", "work", "personal"] as Area[]).map((a) => (
                <button key={a} aria-pressed={area === a} onClick={() => setArea(a)}>{a === "all" ? "All" : a === "work" ? "Work" : "Personal"}</button>
              ))}
            </div>
          </div>
          <nav className="tabs" role="tablist" aria-label="Views">
            <button className="tab" role="tab" aria-selected={tab === "today"} onClick={() => setTab("today")}>Today</button>
            <button className="tab" role="tab" aria-selected={tab === "board"} onClick={() => setTab("board")}>Board</button>
            <button className="tab" role="tab" aria-selected={tab === "inbox"} onClick={() => setTab("inbox")}>
              Review {suggested.length > 0 && <span className="badge">{suggested.length}</span>}
            </button>
            <button className="tab" role="tab" aria-selected={tab === "ask"} onClick={() => setTab("ask")}>Ask</button>
            <button className="tab" role="tab" aria-selected={tab === "apps"} onClick={() => setTab("apps")}>Apps</button>
          </nav>
        </div>
      </header>

      <main className={`main ${tab === "board" ? "" : "narrow"}`}>
        {!data && <div className="empty-state">Loading your tasks…</div>}

        {data && tab !== "apps" && data.connections.some((c) => c.status === "reconnect") && (
          <div className="notice" role="status" data-testid="reconnect-notice">
            <span>{data.connections.filter((c) => c.status === "reconnect").map((c) => (c.provider === "google" ? "Gmail" : c.provider === "slack" ? "Slack" : "WhatsApp bot")).join(" and ")} stopped working. Nothing new comes in from it until you reconnect.</span>
            <button className="btn small" onClick={() => setTab("apps")}>Fix in Apps</button>
          </div>
        )}
        {data && tab === "today" && (
          <>
            <CaptureBar onAdded={() => { say("Got it. Adding in a few seconds…"); setTimeout(load, 4000); }} onError={say} />
            <div className="section-head">
              <h2>Today, in your order</h2>
              <span className="hint">Drag to reorder{data.workspace.learnedFrom ? ` · learned from ${data.workspace.learnedFrom} moves` : ""}</span>
            </div>
            <div ref={dnd.containerRef("today")} className={`list ${today.length === 0 && !dragging ? "empty" : ""} ${dnd.state?.over === "today" && dnd.state.from !== "today" ? "drop-over" : ""}`}>
              {today.length === 0 && !dragging && <span>Nothing ranked for today. Drag a task up from Up next.</span>}
              {withPlaceholder(today, "today", dnd.state).map((t, i, arr) =>
                t === "placeholder" ? <div key="ph" className="placeholder" style={{ height: dnd.state!.height }} /> : (
                  <TaskCard key={t.id} t={t} tz={tz} dnd={dnd} container="today" rank={arr.slice(0, i + 1).filter((x) => x !== "placeholder" && x.id !== dnd.state?.id).length}
                    onOpen={() => setOpenId(t.id)} onDone={() => complete(t)}
                    onKey={(dir) => {
                      const ids = today.map((x) => x.id); const idx = ids.indexOf(t.id) + dir;
                      if (idx < 0 || idx >= ids.length) return;
                      void setToday(insertRelative(data.todayIds, ids, t.id, idx), t.id);
                    }} />
                ),
              )}
            </div>

            <div className="section-head"><h2>Up next</h2><span className="hint">{later.length} open · drag into today</span></div>
            <div ref={dnd.containerRef("later")} className={`list ${later.length === 0 && !dragging ? "empty" : ""} ${dnd.state?.over === "later" && dnd.state.from === "today" ? "drop-over" : ""}`}>
              {later.length === 0 && !dragging && <span>All clear.</span>}
              {withPlaceholder(later, "later", dnd.state?.from === "today" ? dnd.state : dnd.state ? { ...dnd.state, over: null } : null).map((t) =>
                t === "placeholder" ? <div key="ph" className="placeholder" style={{ height: dnd.state!.height }} /> : (
                  <TaskCard key={t.id} t={t} tz={tz} dnd={dnd} container="later" onOpen={() => setOpenId(t.id)} onDone={() => complete(t)} />
                ),
              )}
            </div>

            {assigned.length > 0 && (
              <>
                <div className="section-head"><h2>Given to you by others</h2><span className="hint">{assigned.length}</span></div>
                <div className="list" data-testid="assigned">
                  {assigned.map((a) => (
                    <div key={a.id} className="card" style={{ cursor: "default" }}>
                      <div className="body">
                        <div className={`title ${a.status === "done" ? "done" : ""}`}>{a.title}</div>
                        <div className="meta"><span>From {a.assigned_by}</span>{a.due_at && <span>· {dueLabel(a.due_at, tz)}</span>}</div>
                      </div>
                      <select className="select" style={{ height: 34, fontSize: 13, borderRadius: 999 }} aria-label={`Status of ${a.title}`} value={a.status}
                        onChange={async (e) => {
                          const status = e.target.value as AssignedTask["status"];
                          setAssigned((xs) => xs.map((x) => (x.id === a.id ? { ...x, status } : x)));
                          try { await call("/api/assigned", { id: a.id, status }); } catch (err) { say((err as Error).message); void load(); }
                        }}>
                        <option value="todo">To do</option><option value="in_progress">In progress</option><option value="waiting">Waiting</option><option value="done">Done</option>
                      </select>
                    </div>
                  ))}
                </div>
              </>
            )}

            {delegated.length > 0 && (
              <>
                <div className="section-head"><h2>With your team</h2><span className="hint">{delegated.length}</span></div>
                <div className="list">
                  {delegated.map((t) => <TaskCard key={t.id} t={t} tz={tz} onOpen={() => setOpenId(t.id)} onDone={() => complete(t)} />)}
                </div>
              </>
            )}
          </>
        )}

        {data && tab === "board" && (
          <div className="board" data-dnd-scroll>
            {COLUMNS.map((c) => {
              const items = columnTasks(data.tasks, c.status, inArea);
              const key = `col:${c.status}`;
              return (
                <section key={c.status} className="col" aria-label={c.label}>
                  <div className="col-head">
                    <h3><span className="dot" style={{ background: c.color }} />{c.label}</h3>
                    <span className="n">{items.length}</span>
                  </div>
                  <div ref={dnd.containerRef(key)} className={`list ${dnd.state?.over === key && dnd.state.from !== key ? "drop-over" : ""}`}>
                    {withPlaceholder(items, key, dnd.state).map((t) =>
                      t === "placeholder" ? <div key="ph" className="placeholder" style={{ height: dnd.state!.height }} /> : (
                        <TaskCard key={t.id} t={t} tz={tz} dnd={dnd} container={key} compact onOpen={() => setOpenId(t.id)} onDone={c.status === "done" ? undefined : () => complete(t)} />
                      ),
                    )}
                    {items.length === 0 && !dragging && <div className="empty-state" style={{ padding: 16 }}>Drop here</div>}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {data && tab === "inbox" && (
          <Review tasks={suggested} people={data.people} tz={tz} onOpen={setOpenId}
            onAccept={(t, ownerId) => patchTask(t.id, { status: "todo", owner_id: ownerId }, ownerId && data.people.find((p) => p.id === ownerId)?.is_me ? "Added to your list" : "Assigned")}
            onDismiss={(t) => patchTask(t.id, { status: "dismissed" }, "Dismissed", () => void patchTask(t.id, { status: "suggested" }))} />
        )}

        {data && tab === "ask" && <Ask data={data} tz={tz} onOpen={setOpenId} say={say} />}
        {data && tab === "apps" && <Apps data={data} say={say} onChanged={load} isAdmin={isAdmin} firstRun={data.connections.length === 0 && data.tasks.length === 0} />}
      </main>

      <button className="fab" aria-label="Quick capture" onClick={() => setCaptureOpen(true)}><Icon name="plus" size={24} /></button>

      {open && data && (
        <TaskSheet task={open} people={data.people} tz={tz} onToday={data.todayIds.includes(open.id)}
          onClose={() => setOpenId(null)}
          onPatch={(change, msg) => patchTask(open.id, change, msg)}
          onToggleToday={() => {
            const on = data.todayIds.includes(open.id);
            void setToday(on ? data.todayIds.filter((x) => x !== open.id) : [...data.todayIds, open.id], open.id);
            say(on ? "Moved off today's list" : "Added to the end of today");
          }}
          say={say} />
      )}
      {captureOpen && <CaptureSheet onClose={() => setCaptureOpen(false)} onAdded={() => { setCaptureOpen(false); say("Got it. Adding in a few seconds…"); setTimeout(load, 4000); }} onError={say} />}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}
        </div>
      )}
    </div>
  );
}

interface AssignedTask { id: string; title: string; status: "todo" | "in_progress" | "waiting" | "done"; priority: string; due_at: string | null; source: string; assigned_by: string }

function ownerFields(people: Person[], ownerId: string | null) {
  const p = people.find((x) => x.id === ownerId);
  return { owner_name: p?.name ?? null, owner_is_me: !!p?.is_me };
}

function columnTasks(tasks: Task[], status: Task["status"], keep: (t: Task) => boolean): Task[] {
  return tasks.filter((t) => t.status === status && keep(t)).sort((a, b) =>
    (a.board_rank ?? 1e9) - (b.board_rank ?? 1e9) || (a.due_at ?? "9").localeCompare(b.due_at ?? "9") || b.created_at.localeCompare(a.created_at));
}

function TaskCard({ t, tz, dnd, container, rank, compact, onOpen, onDone, onKey }: {
  t: Task; tz: string; dnd?: ReturnType<typeof useDnd>; container?: string; rank?: number; compact?: boolean;
  onOpen: () => void; onDone?: () => void; onKey?: (dir: -1 | 1) => void;
}) {
  const item = dnd && container ? dnd.itemProps(t.id, container) : null;
  const due = dueLabel(t.due_at, tz);
  const late = isOverdue(t);
  return (
    <div {...(item ?? {})} className={`card ${late ? "overdue" : ""}`} style={item?.style} onClick={onOpen}
      role="button" tabIndex={0} aria-label={`${t.title}. Open details`}
      onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}>
      {rank !== undefined && <span className="rank" aria-hidden="true">{rank}</span>}
      {onDone && (
        <button className={`check ${t.status === "done" ? "done" : ""}`} aria-label="Mark done" onClick={(e) => { e.stopPropagation(); onDone(); }}>
          <Icon name="check" size={14} />
        </button>
      )}
      <div className="body">
        <div className={`title ${t.status === "done" ? "done" : ""}`}>{t.title}</div>
        <div className="meta">
          {due && <span className={late ? "due-late" : ""}>{late ? `Overdue · ${due}` : due}</span>}
          {t.area === "personal" && <span className="pill personal">Personal</span>}
          {t.priority === "urgent" && <span className="pill urgent">Urgent</span>}
          {t.priority === "high" && !compact && <span className="pill high">High</span>}
          {t.status === "waiting" && <span className="pill waiting">Waiting{t.waiting_on_name ? ` on ${t.waiting_on_name}` : ""}</span>}
          {t.owner_id && !t.owner_is_me && <span>{t.owner_name}</span>}
          <span className="pill src">{originLabel(t)}</span>
          {t.duplicates > 0 && <span title="Also arrived on another channel">+{t.duplicates}</span>}
        </div>
      </div>
      {dnd && container && (
        <button className="grip" aria-label={onKey ? "Drag to reorder, or use arrow keys" : "Drag"} {...dnd.gripProps(t.id, container)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (!onKey) return;
            if (e.key === "ArrowUp") { e.preventDefault(); onKey(-1); }
            if (e.key === "ArrowDown") { e.preventDefault(); onKey(1); }
          }}>
          <Icon name="grip" size={18} />
        </button>
      )}
    </div>
  );
}

function Review({ tasks, people, tz, onOpen, onAccept, onDismiss }: {
  tasks: Task[]; people: Person[]; tz: string; onOpen: (id: string) => void;
  onAccept: (t: Task, ownerId: string | null) => void; onDismiss: (t: Task) => void;
}) {
  const [choice, setChoice] = useState<Record<string, string>>({});
  const team = people.filter((p) => p.kind !== "personal");
  if (!tasks.length) return <div className="empty-state">Nothing to review. New tasks that need your decision show up here.</div>;
  return (
    <>
      <div className="section-head"><h2>Needs your decision</h2><span className="hint">Choose who does each one</span></div>
      <div className="list">
        {tasks.map((t) => {
          const picked = choice[t.id] ?? t.owner_id ?? people.find((p) => p.is_me)?.id ?? "";
          const person = people.find((p) => p.id === picked);
          return (
            <article key={t.id} className="suggest">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <button className="suggest-title" onClick={() => onOpen(t.id)}>{t.title}</button>
                <span className="pill src">{originLabel(t)}</span>
              </div>
              <div className="suggest-meta">
                <span>{[t.from_name && `From ${t.from_name}`, t.due_at && dueLabel(t.due_at, tz), t.owner_name && !t.owner_is_me && `Suggested for ${t.owner_name}`].filter(Boolean).join(" · ")}</span>
                {t.area === "personal" && <span className="pill personal">Personal</span>}
              </div>
              {t.quote && <div className="quote">{t.quote}</div>}
              <div className="row">
                <label className="field" style={{ flex: "1 1 180px" }}>
                  Who does it
                  <select className="select" value={picked} onChange={(e) => setChoice({ ...choice, [t.id]: e.target.value })}>
                    {team.map((p) => <option key={p.id} value={p.id}>{p.is_me ? `Me (${p.name})` : p.name}</option>)}
                  </select>
                </label>
                <div className="row" style={{ alignSelf: "flex-end" }}>
                  <button className="btn ghosty" onClick={() => onDismiss(t)}>Dismiss</button>
                  <button className="btn primary" onClick={() => onAccept(t, picked || null)}>{person?.is_me ? "Add to my list" : `Assign to ${person?.name ?? "them"}`}</button>
                </div>
              </div>
              {person?.muted && <div className="note">{person.name} won&apos;t be notified while you are testing.</div>}
            </article>
          );
        })}
      </div>
    </>
  );
}

function Ask({ data, tz, onOpen, say }: { data: Data; tz: string; onOpen: (id: string) => void; say: (s: string) => void }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<{ q: string; answer: string; task_ids: string[] }[]>([]);
  const byId = new Map(data.tasks.map((t) => [t.id, t]));

  async function ask(question: string) {
    if (!question.trim() || busy) return;
    setBusy(true);
    try {
      const a = await call("/api/ask", { question });
      setTurns((xs) => [...xs, { q: question, ...a }]);
      setQ("");
    } catch (err) { say((err as Error).message); }
    setBusy(false);
  }

  return (
    <>
      <div className="chat">
        {turns.length === 0 && !busy && (
          <>
            <div className="bubble-ai">Ask anything about your tasks.</div>
            <div className="chips">
              {["What's due today?", "What's overdue?", "What am I waiting on?"].map((x) => (
                <button key={x} className="chip" onClick={() => void ask(x)}>{x}</button>
              ))}
            </div>
          </>
        )}
        {turns.map((t, i) => (
          <div key={i} style={{ display: "contents" }}>
            <div className="bubble-me">{t.q}</div>
            <div className="bubble-ai">
              <div>{t.answer}</div>
              {t.task_ids.map((id) => byId.get(id)).filter(Boolean).map((x) => (
                <button key={x!.id} className="attach" onClick={() => onOpen(x!.id)}>
                  <span>{x!.title}</span><span className="side">{dueLabel(x!.due_at, tz) ?? x!.status} ›</span>
                </button>
              ))}
            </div>
          </div>
        ))}
        {busy && <div className="bubble-ai" style={{ color: "var(--muted)" }}>Thinking…</div>}
      </div>
      <form className="capture" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
        <Icon name="sparkle" size={18} />
        <label className="sr-only" htmlFor="ask">Ask about your tasks</label>
        <input id="ask" value={q} onChange={(e) => setQ(e.target.value)} placeholder="What's pending with Rohit? What's due this week?" />
        <button className="btn primary small" disabled={busy || !q.trim()}>{busy ? "Thinking…" : "Ask"}</button>
      </form>
    </>
  );
}

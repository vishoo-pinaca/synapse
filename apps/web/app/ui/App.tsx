"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { placeAt, useDnd, withPlaceholder, type DropResult } from "./dnd";
import { TaskSheet } from "./TaskSheet";
import { CaptureBar, CaptureSheet } from "./Capture";
import { Icon } from "./Icon";
import { Apps } from "./Apps";
import { Nav } from "./Nav";
import { Footer } from "./Footer";
import { Filters, filtersOn, matches, SortSelect, sortTasks } from "./Filters";
import { CardMenu, type CardMenuActions } from "./CardMenu";
import { ShortcutSheet, useShortcuts } from "./Shortcuts";
import { useTheme } from "./theme";
import { useUrlState, type Tab } from "./useUrlState";
import { dueLabel, isOverdue, originLabel, type Data, type Person, type Task } from "./model";

const TITLES: Record<Tab, string> = { today: "Today", board: "Board", inbox: "Review", ask: "Ask", apps: "Apps" };

const COLUMNS: { status: Task["status"]; label: string; color: string }[] = [
  { status: "suggested", label: "Suggested", color: "var(--accent-2)" },
  { status: "todo", label: "To do", color: "var(--muted)" },
  { status: "in_progress", label: "In progress", color: "var(--accent)" },
  { status: "waiting", label: "Waiting", color: "var(--ink)" },
  { status: "done", label: "Done", color: "var(--ok)" },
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

export function App({ firstName, name, email, isAdmin }: { firstName: string; name: string; email: string; isAdmin: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  // The view, the open task and the filters live in the address bar: refresh, back and shared links all work.
  const [url, setUrl] = useUrlState();
  const tab = url.view, area = url.area, openId = url.task;
  const setTab = useCallback((view: Tab) => setUrl({ view }, "push"), [setUrl]);
  const openRef = useRef<string | null>(null);
  openRef.current = openId;
  const pushedTask = useRef(false);
  /** Opening a task adds a history entry, so Back closes it; closing it ourselves steps back over that entry. */
  const setOpenId = useCallback((id: string | null) => {
    if (id) {
      if (openRef.current) setUrl({ task: id }, "replace");
      else { pushedTask.current = true; setUrl({ task: id }, "push"); }
    } else if (pushedTask.current) { pushedTask.current = false; window.history.back(); }
    else setUrl({ task: null }, "replace");
  }, [setUrl]);
  useEffect(() => { if (!openId) pushedTask.current = false; }, [openId]);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const searchRef = useRef<HTMLInputElement>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(true);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);

  const say = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), undo ? 6000 : 3500);
  }, []);

  const [assigned, setAssigned] = useState<AssignedTask[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [pending, setPending] = useState(0);
  const knownIds = useRef<Set<string>>(new Set());
  const firstLoad = useRef(true);
  const load = useCallback(async (): Promise<Data | null> => {
    setSyncing(true);
    try {
      const d: Data = await call("/api/tasks/list");
      setData(d);
      setLoadError(false);
      setLastSync(new Date());
      knownIds.current = new Set(d.tasks.map((t) => t.id));
      if (firstLoad.current) {
        firstLoad.current = false;
        const q = new URLSearchParams(window.location.search);
        if (q.get("connected") || q.get("error")) {
          setUrl({ view: "apps" }, "replace"); // also drops ?connected / ?error from the address
          if (q.get("connected")) say("Connected");
          if (q.get("error")) say("That did not work. Please try again.");
        } else if (d.connections.length === 0 && d.tasks.length === 0) setUrl({ view: "apps" }, "replace");
      }
      setAssigned((await call("/api/assigned")).tasks);
      return d;
    } catch (e) { setLoadError(true); say((e as Error).message); return null; }
    finally { setSyncing(false); }
  }, [say, setUrl]);

  /** After a capture, show an "Adding…" card and poll until a new task shows up (the AI needs a few seconds). */
  const trackCapture = useCallback(async () => {
    const before = new Set(knownIds.current);
    setPending((n) => n + 1);
    let found = false;
    for (let i = 0; i < 10 && !found; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const d = await load();
      found = !!d && d.tasks.some((t) => !before.has(t.id));
    }
    setPending((n) => Math.max(0, n - 1));
    if (!found) say("Still working on it. It will show up shortly.");
  }, [load, say]);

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
  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => { setOnline(true); void load(); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, [load]);

  const tz = data?.workspace.timezone ?? "Asia/Kolkata";
  const byId = useMemo(() => new Map((data?.tasks ?? []).map((t) => [t.id, t])), [data]);
  const filters = useMemo(() => ({ area: url.area, source: url.source, priority: url.priority, owner: url.owner, due: url.due }), [url.area, url.source, url.priority, url.owner, url.due]);
  /** Passes the Work/Personal switch and every other filter that is on. */
  const inArea = useCallback((t: Task) => matches(t, filters, tz), [filters, tz]);

  const todayAll = useMemo(() => (data?.todayIds ?? []).map((id) => byId.get(id)).filter((t): t is Task => !!t), [data, byId]);
  const today = todayAll.filter(inArea);
  const mineOpen = (data?.tasks ?? []).filter((t) => ["todo", "in_progress", "waiting"].includes(t.status) && (t.owner_is_me || !t.owner_id));
  const later = sortTasks(mineOpen.filter((t) => !data?.todayIds.includes(t.id) && inArea(t)), url.sort);
  const delegated = (data?.tasks ?? []).filter((t) => t.owner_id && !t.owner_is_me && ["todo", "in_progress", "waiting"].includes(t.status) && inArea(t));
  const suggested = (data?.tasks ?? []).filter((t) => t.status === "suggested" && inArea(t));
  const overdue = mineOpen.filter((t) => isOverdue(t) && inArea(t)).length;
  const areaNote = area === "all" ? "" : ` (${area === "work" ? "Work" : "Personal"})`;
  const live = (data?.tasks ?? []).filter((t) => t.status !== "done" && t.status !== "dismissed");
  const hidden = filtersOn(filters) ? live.length - live.filter(inArea).length : 0;
  const sources = useMemo(() => [...new Set((data?.tasks ?? []).map((t) => t.source))].sort(), [data]);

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

  const toggleToday = useCallback((id: string) => {
    if (!data) return;
    const on = data.todayIds.includes(id);
    void setToday(on ? data.todayIds.filter((x) => x !== id) : [...data.todayIds, id], id);
    say(on ? "Moved off today's list" : "Added to the end of today");
  }, [data, setToday, say]);

  /** What the "more" menu on a card can do. Every edit can be undone from the toast. */
  const cardMenu = (t: Task): CardMenuActions => ({
    tz,
    inToday: !!data?.todayIds.includes(t.id),
    meId: data?.people.find((p) => p.is_me)?.id ?? null,
    onToggleToday: () => toggleToday(t.id),
    onDone: () => complete(t),
    onPatch: (change, okText) => {
      const before = Object.fromEntries((Object.keys(change) as (keyof Task)[]).map((k) => [k, t[k]])) as Partial<Task>;
      void patchTask(t.id, change, okText, () => void patchTask(t.id, before));
    },
  });

  useShortcuts(!openId && !captureOpen && !helpOpen, {
    "/": () => searchRef.current?.focus(),
    n: () => setCaptureOpen(true),
    r: () => void load(),
    "?": () => setHelpOpen(true),
    "1": () => setTab("today"), "2": () => setTab("board"), "3": () => setTab("inbox"), "4": () => setTab("ask"), "5": () => setTab("apps"),
  });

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
      <Nav tab={tab} onTab={setTab} reviewCount={suggested.length} tasks={data?.tasks ?? []} tz={tz}
        onOpenTask={setOpenId} onCapture={() => setCaptureOpen(true)}
        user={{ name: name || firstName, email, workspace: data?.workspace.name ?? "" }}
        theme={theme} onTheme={setTheme} onShortcuts={() => setHelpOpen(true)} searchRef={searchRef} />

      <main className={`main ${tab === "board" ? "" : "narrow"}`}>
        <div className="page-head">
          {tab === "today" ? (
            <>
              <div className="date">{now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: tz })}</div>
              <h1>{greet}, {firstName}</h1>
              <div className="summary">
                {data ? `${today.length} on today's list${areaNote}${overdue ? `, ${overdue} overdue` : ""}${suggested.length ? `, ${suggested.length} to review` : ""}` : "Loading…"}
              </div>
            </>
          ) : <h1>{TITLES[tab]}</h1>}
        </div>
        {data && (tab === "today" || tab === "board" || tab === "inbox") && (
          <Filters f={filters} people={data.people} sources={sources} hidden={hidden}
            onChange={(patch) => setUrl(patch, "replace")}
            onClear={() => setUrl({ area: "all", source: "", priority: "", owner: "", due: "" }, "replace")} />
        )}

        {!data && !loadError && (
          <div className="skels" role="status" aria-label="Loading your tasks">
            {[0, 1, 2, 3, 4].map((i) => <div key={i} className="skel" />)}
          </div>
        )}
        {!data && loadError && (
          <div className="empty-state" role="alert">
            <p>Could not load your tasks. Check your connection and try again.</p>
            <button className="btn primary" onClick={() => void load()}>Retry</button>
          </div>
        )}

        {data && tab !== "apps" && data.connections.some((c) => c.status === "reconnect") && (
          <div className="notice" role="status" data-testid="reconnect-notice">
            <span>{data.connections.filter((c) => c.status === "reconnect").map((c) => (c.provider === "google" ? "Gmail" : c.provider === "slack" ? "Slack" : "WhatsApp bot")).join(" and ")} stopped working. Nothing new comes in from it until you reconnect.</span>
            <button className="btn small" onClick={() => setTab("apps")}>Fix in Apps</button>
          </div>
        )}
        {data && tab === "today" && (
          <>
            <CaptureBar onAdded={() => { say("Got it."); void trackCapture(); }} onError={say} />
            {pending > 0 && <div className="card pending" role="status"><div className="body"><div className="title">Adding {pending > 1 ? `${pending} captures` : "your task"}…</div><div className="meta"><span>AI is reading it. This takes a few seconds.</span></div></div></div>}
            <div className="section-head">
              <h2>Today, in your order</h2>
              <span className="hint">Drag to reorder{data.workspace.learnedFrom ? ` · learned from ${data.workspace.learnedFrom} moves` : ""}</span>
            </div>
            <div ref={dnd.containerRef("today")} className={`list ${today.length === 0 && !dragging ? "empty" : ""} ${dnd.state?.over === "today" && dnd.state.from !== "today" ? "drop-over" : ""}`}>
              {today.length === 0 && !dragging && <span>Nothing ranked for today. Tap the star on a task in Up next, or drag it up.</span>}
              {withPlaceholder(today, "today", dnd.state).map((t, i, arr) =>
                t === "placeholder" ? <div key="ph" className="placeholder" style={{ height: dnd.state!.height }} /> : (
                  <TaskCard key={t.id} t={t} tz={tz} dnd={dnd} container="today" menu={cardMenu(t)} rank={arr.slice(0, i + 1).filter((x) => x !== "placeholder" && x.id !== dnd.state?.id).length}
                    onOpen={() => setOpenId(t.id)} onDone={() => complete(t)}
                    onKey={(dir) => {
                      const ids = today.map((x) => x.id); const idx = ids.indexOf(t.id) + dir;
                      if (idx < 0 || idx >= ids.length) return;
                      void setToday(insertRelative(data.todayIds, ids, t.id, idx), t.id);
                    }} />
                ),
              )}
            </div>

            <div className="section-head">
              <h2>Up next</h2>
              <span className="hint">{later.length} open · drag into today <SortSelect sort={url.sort} onChange={(sort) => setUrl({ sort }, "replace")} /></span>
            </div>
            <div ref={dnd.containerRef("later")} className={`list ${later.length === 0 && !dragging ? "empty" : ""} ${dnd.state?.over === "later" && dnd.state.from === "today" ? "drop-over" : ""}`}>
              {later.length === 0 && !dragging && <span>All clear.</span>}
              {withPlaceholder(later, "later", dnd.state?.from === "today" ? dnd.state : dnd.state ? { ...dnd.state, over: null } : null).map((t) =>
                t === "placeholder" ? <div key="ph" className="placeholder" style={{ height: dnd.state!.height }} /> : (
                  <TaskCard key={t.id} t={t} tz={tz} dnd={dnd} container="later" menu={cardMenu(t)} onOpen={() => setOpenId(t.id)} onDone={() => complete(t)}
                    onToday={() => { void setToday([...data.todayIds, t.id], t.id); say("Added to the end of today"); }} />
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
                      <select className="select" style={{ height: 34, fontSize: 14 }} aria-label={`Status of ${a.title}`} value={a.status}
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
                  {delegated.map((t) => <TaskCard key={t.id} t={t} tz={tz} menu={cardMenu(t)} onOpen={() => setOpenId(t.id)} onDone={() => complete(t)} />)}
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
                        <TaskCard key={t.id} t={t} tz={tz} dnd={dnd} container={key} compact menu={cardMenu(t)} onOpen={() => setOpenId(t.id)} onDone={c.status === "done" ? undefined : () => complete(t)} />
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

      <Footer workspace={data?.workspace.name ?? ""} connections={data?.connections ?? []} lastSync={lastSync} syncing={syncing} online={online} tz={tz}
        onRefresh={() => void load()} onShortcuts={() => setHelpOpen(true)} theme={theme} onTheme={setTheme} />

      <button className="fab" aria-label="Quick capture" onClick={() => setCaptureOpen(true)}><Icon name="plus" size={24} /></button>

      {open && data && (
        <TaskSheet task={open} people={data.people} tz={tz} onToday={data.todayIds.includes(open.id)}
          onClose={() => setOpenId(null)}
          onPatch={(change, msg) => patchTask(open.id, change, msg)}
          onToggleToday={() => toggleToday(open.id)}
          say={say} />
      )}
      {captureOpen && <CaptureSheet onClose={() => setCaptureOpen(false)} onAdded={() => { setCaptureOpen(false); say("Got it."); void trackCapture(); }} onError={say} />}
      {helpOpen && <ShortcutSheet onClose={() => setHelpOpen(false)} />}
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

function TaskCard({ t, tz, dnd, container, rank, compact, menu, onOpen, onDone, onToday, onKey }: {
  t: Task; tz: string; dnd?: ReturnType<typeof useDnd>; container?: string; rank?: number; compact?: boolean; menu?: CardMenuActions;
  onOpen: () => void; onDone?: () => void; onToday?: () => void; onKey?: (dir: -1 | 1) => void;
}) {
  const item = dnd && container ? dnd.itemProps(t.id, container) : null;
  const due = dueLabel(t.due_at, tz);
  const late = isOverdue(t);
  return (
    <div {...(item ?? {})} className={`card ${late ? "overdue" : ""}`} style={item?.style} onClick={onOpen}
      role="button" tabIndex={0} aria-label={`${t.title}. Open details`}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(); }}>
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
      {onToday && (
        <button className="icon-btn mini" aria-label={`Add "${t.title}" to today`} title="Add to today" onClick={(e) => { e.stopPropagation(); onToday(); }}>
          <Icon name="star" size={16} />
        </button>
      )}
      {menu && <CardMenu t={t} {...menu} />}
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

"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { fromLocalInput, SOURCE_LABEL, toLocalInput, type Person, type Task } from "./model";

const STATUS_LABEL: Record<string, string> = { suggested: "Suggested", todo: "To do", in_progress: "In progress", waiting: "Waiting", done: "Done", dismissed: "Dismissed" };

export function TaskSheet({ task: t, people, tz, onToday, onClose, onPatch, onToggleToday, say }: {
  task: Task; people: Person[]; tz: string; onToday: boolean;
  onClose: () => void; onPatch: (change: Partial<Task>, msg?: string) => void; onToggleToday: () => void; say: (s: string) => void;
}) {
  const [title, setTitle] = useState(t.title);
  const [reply, setReply] = useState("");
  const [instruction, setInstruction] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  useEffect(() => { setTitle(t.title); setReply(""); setInstruction(""); }, [t.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);

  const channel = SOURCE_LABEL[t.source] ?? t.source;
  const mine = t.owner_is_me || !t.owner_id;

  async function draft() {
    setDrafting(true);
    try {
      const res = await fetch(`/api/tasks/${t.id}/draft`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instruction }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setReply(d.draft);
    } catch (e) { say((e as Error).message || "Could not draft a reply"); }
    setDrafting(false);
  }
  async function send() {
    setSending(true);
    try {
      const res = await fetch(`/api/tasks/${t.id}/reply`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: reply }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setReply("");
      say(`Sent on ${channel}`);
    } catch (e) { say((e as Error).message || "Could not send"); }
    setSending(false);
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="sheet" role="dialog" aria-label="Task details">
        <div className="sheet-head">
          <div className="row" style={{ gap: 6 }}>
            <span className="pill src">{channel}</span>
            {t.area === "personal" && <span className="pill personal">Personal</span>}
            {t.from_name && <span style={{ fontSize: 13, color: "#5B606B" }}>from {t.from_name}</span>}
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="sheet-body">
          <label className="field">Task
            <input className="input" style={{ fontSize: 16, fontWeight: 600, height: 44 }} value={title} onChange={(e) => setTitle(e.target.value)}
              onBlur={() => title.trim() && title !== t.title && onPatch({ title: title.trim() }, "Saved")} />
          </label>

          <div className="row">
            {t.status !== "done"
              ? <button className="btn primary" onClick={() => { onPatch({ status: "done", completed_at: new Date().toISOString() }, "Marked done"); onClose(); }}><Icon name="check" />Mark done</button>
              : <button className="btn" onClick={() => onPatch({ status: "todo", completed_at: null }, "Reopened")}>Reopen</button>}
            {mine && t.status !== "done" && t.status !== "suggested" && (
              <button className="btn" onClick={onToggleToday}><Icon name="star" />{onToday ? "Remove from today" : "Add to today"}</button>
            )}
            {t.source_link && <a className="btn ghosty" href={t.source_link} target="_blank" rel="noreferrer"><Icon name="link" />Open in {channel}</a>}
          </div>

          <div className="grid2">
            <label className="field">Status
              <select className="select" value={t.status} onChange={(e) => onPatch({ status: e.target.value as Task["status"] }, "Saved")}>
                {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field">Who does it
              <select className="select" value={t.owner_id ?? ""} onChange={(e) => onPatch({ owner_id: e.target.value || null }, "Saved")}>
                <option value="">Nobody yet</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.is_me ? `Me (${p.name})` : p.name}</option>)}
              </select>
            </label>
            <label className="field">Due
              <input className="input" type="datetime-local" value={toLocalInput(t.due_at, tz)} onChange={(e) => onPatch({ due_at: fromLocalInput(e.target.value, tz) }, "Saved")} />
            </label>
            <label className="field">Priority
              <select className="select" value={t.priority} onChange={(e) => onPatch({ priority: e.target.value as Task["priority"] }, "Saved")}>
                <option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
              </select>
            </label>
          </div>
          <div className="seg" role="group" aria-label="Area" style={{ alignSelf: "flex-start" }}>
            <button aria-pressed={t.area === "work"} onClick={() => onPatch({ area: "work" })}>Work</button>
            <button aria-pressed={t.area === "personal"} onClick={() => onPatch({ area: "personal" })}>Personal</button>
          </div>
          {people.find((p) => p.id === t.owner_id)?.muted && <div style={{ fontSize: 12, color: "#5B606B" }}>{t.owner_name} won&apos;t be notified while you are testing.</div>}

          {t.details && <div style={{ fontSize: 14, color: "#3D414A", whiteSpace: "pre-wrap" }}>{t.details}</div>}
          {t.quote && (
            <div className="field">Original message<div className="quote" style={{ maxHeight: 200, overflow: "auto" }}>{t.quote}</div></div>
          )}

          {t.can_reply && (
            <section className="field" style={{ gap: 8 }}>
              <span>Reply on {channel}{t.from_name ? ` to ${t.from_name}` : ""}</span>
              <div className="row">
                <input className="input" style={{ flex: 1, minWidth: 0 }} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Optional: what to say, e.g. yes, Thursday works" />
                <button className="btn" onClick={draft} disabled={drafting}><Icon name="sparkle" />{drafting ? "Drafting…" : "Draft"}</button>
              </div>
              <textarea className="textarea" value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write your reply, or let Claude draft it" />
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button className="btn primary" disabled={sending || !reply.trim()} onClick={send}><Icon name="send" />{sending ? "Sending…" : `Send on ${channel}`}</button>
              </div>
              <span style={{ fontWeight: 400 }}>Goes out in the same thread, as you. Nothing is sent until you press Send.</span>
            </section>
          )}
        </div>
      </aside>
    </>
  );
}

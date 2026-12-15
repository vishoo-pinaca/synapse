"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

// Browser dictation (Chrome, Edge, Safari). Nothing leaves the device but the text.
function useDictation(onText: (t: string) => void) {
  const [live, setLive] = useState(false);
  const rec = useRef<any>(null);
  const supported = typeof window !== "undefined" && ("webkitSpeechRecognition" in window || "SpeechRecognition" in window);
  function toggle() {
    if (live) { rec.current?.stop(); return; }
    const R = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    const r = new R();
    r.lang = "en-IN";
    r.interimResults = false;
    r.onresult = (e: any) => onText(Array.from(e.results).map((x: any) => x[0].transcript).join(" "));
    r.onend = () => setLive(false);
    r.onerror = () => setLive(false);
    rec.current = r;
    r.start();
    setLive(true);
  }
  return { live, toggle, supported };
}

async function capture(text: string) {
  const res = await fetch("/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not add that");
}

export function CaptureBar({ onAdded, onError }: { onAdded: () => void; onError: (s: string) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const mic = useDictation((t) => setText((x) => (x ? `${x} ${t}` : t)));
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try { await capture(text); setText(""); onAdded(); } catch (err) { onError((err as Error).message); }
    setBusy(false);
  }
  return (
    <form className="capture" onSubmit={submit} style={{ marginTop: 8 }}>
      <label className="sr-only" htmlFor="capture">Add a task</label>
      <input id="capture" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add anything: call Mom at 7, send deck to Priya by Friday…" autoComplete="off" />
      {ready && mic.supported && (
        <button type="button" className={`icon-btn ${mic.live ? "live" : ""}`} aria-label={mic.live ? "Stop dictation" : "Dictate"} onClick={mic.toggle}><Icon name="mic" /></button>
      )}
      <button className="btn primary small" disabled={busy || !text.trim()}>Add</button>
    </form>
  );
}

export function CaptureSheet({ onClose, onAdded, onError }: { onClose: () => void; onAdded: () => void; onError: (s: string) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const mic = useDictation((t) => setText((x) => (x ? `${x} ${t}` : t)));
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ref.current?.focus(); const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  async function submit() {
    if (!text.trim()) return;
    setBusy(true);
    try { await capture(text); onAdded(); } catch (err) { onError((err as Error).message); }
    setBusy(false);
  }
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Quick capture" style={{ height: "auto" }}>
        <div className="sheet-head"><strong>Quick capture</strong><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
        <div className="sheet-body">
          <textarea ref={ref} className="textarea" value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit(); }}
            placeholder={"One or several things, in your words.\nCall Mom tonight. Book dinner with wife for Saturday. Ask Rahul for the GST filing."} />
          <div className="row" style={{ justifyContent: "space-between" }}>
            {mic.supported ? <button type="button" className={`btn ${mic.live ? "primary" : ""}`} onClick={mic.toggle}><Icon name="mic" />{mic.live ? "Listening… tap to stop" : "Speak"}</button> : <span />}
            <button className="btn primary" disabled={busy || !text.trim()} onClick={submit}>{busy ? "Adding…" : "Add tasks"}</button>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>AI splits it into tasks, sorts work from personal, and asks you before giving anything to someone else.</div>
        </div>
      </div>
    </>
  );
}

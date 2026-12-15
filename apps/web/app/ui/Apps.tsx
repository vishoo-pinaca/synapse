"use client";
import { useState } from "react";
import { WhatsAppLink } from "./WhatsAppLink";
import { Accounts } from "./Accounts";
import type { Data, Person } from "./model";

async function send(path: string, method: string, body: unknown) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error ?? "Something went wrong");
  return d;
}

/** Pick the tools you use (all optional), and the people you work with. */
export function Apps({ data, say, onChanged, firstRun, isAdmin }: { data: Data; say: (s: string) => void; onChanged: () => void; firstRun: boolean; isAdmin: boolean }) {
  const conn = (p: string) => data.connections.filter((c) => c.provider === p);
  const [wa, setWa] = useState({ phone_number_id: "", access_token: "" });
  const [showBot, setShowBot] = useState(false);
  const disconnect = async (provider: string, account_ref: string, label: string) => {
    if (!window.confirm(`Disconnect ${label}? Tasks already made from it stay.`)) return;
    try { await send("/api/connections", "DELETE", { provider, account_ref }); say(`${label} disconnected`); onChanged(); } catch (e) { say((e as Error).message); }
  };
  async function connectWa(e: React.FormEvent) {
    e.preventDefault();
    try { await send("/api/whatsapp/connect", "POST", wa); setWa({ phone_number_id: "", access_token: "" }); say("WhatsApp bot connected"); onChanged(); }
    catch (err) { say((err as Error).message); }
  }

  return (
    <>
      {firstRun && (
        <div className="answer" style={{ marginTop: 8, background: "var(--accent-soft)" }}>
          <strong style={{ fontSize: 16 }}>Welcome. Pick the tools you use.</strong>
          <div style={{ fontSize: 14, color: "var(--ink-2)", lineHeight: 1.5 }}>
            Everything is optional, and you can change it any time here. Your space is private: nobody else, including other founders or your manager, can see your messages or tasks. People you assign work to see only that task.
          </div>
        </div>
      )}
      <div className="section-head"><h2>Your tools</h2><span className="hint">Connect only what you want</span></div>
      <div className="answer" style={{ gap: 0 }}>
        <Tool name="Gmail and Google Calendar" what="Tasks from your inbox, replies in the same thread, and your meetings in the morning summary. You can add more than one account."
          accounts={conn("google").map((c) => c.account_ref)} broken={conn("google").map((c) => c.status === "reconnect")}
          reconnect="/api/auth/google/start?account=" addAnother="/api/auth/google/start?another=1"
          connect={<a className="btn primary" href="/api/auth/google/start?connect=1">Connect</a>}
          onDisconnect={(ref) => disconnect("google", ref, "Gmail")} />
        <Tool name="Slack" what="Your DMs, group DMs and messages that mention you. Replies go in the same channel and thread, as you."
          accounts={conn("slack").map((c) => c.account_ref)} labels={conn("slack").map((c) => c.team_name ?? c.account_ref)}
          broken={conn("slack").map((c) => c.status === "reconnect")} reconnect="/api/auth/slack/start"
          connect={<a className="btn primary" href="/api/auth/slack/start">Connect</a>}
          onDisconnect={(ref) => disconnect("slack", ref, "Slack")} />
        <WhatsAppLink say={say} />
        <div className="conn" style={{ flexDirection: "column", alignItems: "stretch" }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <strong>WhatsApp Business bot</strong>
              <div className="status-off">{conn("whatsapp").length ? `Number ID ${conn("whatsapp")[0].account_ref}` : "Optional. A separate business number you can text tasks and questions to."}</div>
            </div>
            {conn("whatsapp").length
              ? <button className="btn" onClick={() => disconnect("whatsapp", conn("whatsapp")[0].account_ref, "WhatsApp bot")}>Disconnect</button>
              : <button className="btn" onClick={() => setShowBot(!showBot)}>{showBot ? "Hide" : "Set up"}</button>}
          </div>
          {showBot && conn("whatsapp").length === 0 && (
            <form onSubmit={connectWa} className="grid2" style={{ marginTop: 10 }}>
              <label className="field">Phone number ID<input className="input" inputMode="numeric" value={wa.phone_number_id} onChange={(e) => setWa({ ...wa, phone_number_id: e.target.value.trim() })} /></label>
              <label className="field">Permanent access token<input className="input" type="password" autoComplete="off" value={wa.access_token} onChange={(e) => setWa({ ...wa, access_token: e.target.value.trim() })} /></label>
              <div style={{ gridColumn: "1 / -1" }}><button className="btn primary">Connect bot</button></div>
            </form>
          )}
        </div>
      </div>

      <People people={data.people} say={say} onChanged={onChanged} />
      {isAdmin && <Accounts say={say} />}

      <form action="/api/auth/logout" method="post" style={{ marginTop: 20 }}>
        <button className="btn ghosty" type="submit">Sign out</button>
      </form>
    </>
  );
}

function Tool({ name, what, accounts, labels, broken, reconnect, addAnother, connect, onDisconnect }: {
  name: string; what: string; accounts: string[]; labels?: string[]; broken?: boolean[]; reconnect?: string; addAnother?: string;
  connect: React.ReactNode; onDisconnect: (ref: string) => void;
}) {
  return (
    <div className="conn" style={{ alignItems: "flex-start" }}>
      <div style={{ minWidth: 0 }}>
        <strong>{name}</strong>
        <div className="status-off" style={{ lineHeight: 1.45 }}>{what}</div>
        {accounts.map((a, i) => (
          <div key={a} className="row" style={{ marginTop: 6, gap: 8 }}>
            {broken?.[i]
              ? <span className="status-warn">Needs reconnecting</span>
              : <span className="status-ok">Connected</span>}
            <span style={{ fontSize: 13, overflowWrap: "anywhere" }}>{labels?.[i] ?? a}</span>
            {broken?.[i] && reconnect && <a className="btn primary small" href={reconnect.endsWith("=") ? reconnect + encodeURIComponent(a) : reconnect}>Reconnect</a>}
            <button className="btn ghosty small" onClick={() => onDisconnect(a)}>Disconnect</button>
          </div>
        ))}
        {accounts.length > 0 && addAnother && <a className="btn ghosty small" style={{ marginTop: 6 }} href={addAnother}>Add another account</a>}
      </div>
      {accounts.length === 0 && connect}
    </div>
  );
}

function People({ people, say, onChanged }: { people: Person[]; say: (s: string) => void; onChanged: () => void }) {
  const [form, setForm] = useState({ name: "", email: "", whatsapp_number: "" });
  const others = people.filter((p) => !p.is_me);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try { await send("/api/people", "POST", form); setForm({ name: "", email: "", whatsapp_number: "" }); say("Added"); onChanged(); }
    catch (err) { say((err as Error).message); }
  }
  async function patch(id: string, change: Record<string, unknown>) {
    try { await send("/api/people", "PATCH", { id, ...change }); onChanged(); } catch (err) { say((err as Error).message); }
  }
  return (
    <>
      <div className="section-head"><h2>People you work with</h2><span className="hint">{others.length}</span></div>
      <div className="answer" style={{ gap: 0 }}>
        <div style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5, paddingBottom: 8 }}>
          Add their work email so they can sign in and see the tasks you give them, and only those. Muted people get no messages from the app.
        </div>
        {others.map((p) => (
          <div key={p.id} className="conn" style={{ flexWrap: "wrap" }}>
            <div style={{ minWidth: 0, flex: "1 1 180px" }}>
              <strong>{p.name}</strong>
              <input className="input" style={{ width: "100%", marginTop: 6 }} aria-label={`${p.name} email`} placeholder="Work email" defaultValue={p.email ?? ""}
                onBlur={(e) => e.target.value.trim().toLowerCase() !== (p.email ?? "") && patch(p.id, { email: e.target.value })} />
            </div>
            <label className="row" style={{ fontSize: 13, gap: 6 }}>
              <input type="checkbox" checked={p.muted} onChange={(e) => patch(p.id, { muted: e.target.checked })} /> Muted
            </label>
          </div>
        ))}
        <form onSubmit={add} className="grid2" style={{ paddingTop: 12, borderTop: "1px solid var(--line-soft)" }}>
          <label className="field">Name<input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field">Work email<input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label className="field">WhatsApp (optional)<input className="input" inputMode="tel" value={form.whatsapp_number} onChange={(e) => setForm({ ...form, whatsapp_number: e.target.value })} /></label>
          <div style={{ alignSelf: "end" }}><button className="btn primary" disabled={!form.name.trim()}>Add person</button></div>
        </form>
      </div>
    </>
  );
}

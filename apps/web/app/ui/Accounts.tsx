"use client";
import { useCallback, useEffect, useState } from "react";

interface User { id: string; name: string | null; email: string; is_admin: boolean; disabled: boolean; active: boolean; last_login_at: string | null }
interface Invite { id: string; email: string; name: string | null; make_admin: boolean; expires_at: string }

async function call(path: string, method: string, body?: unknown) {
  const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error ?? "Something went wrong");
  return d;
}

/** Admin only: invite people, and disable, reset, promote or remove accounts. Never shows anyone's tasks. */
export function Accounts({ say }: { say: (s: string) => void }) {
  const [users, setUsers] = useState<User[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [form, setForm] = useState({ name: "", email: "", admin: false });
  const [link, setLink] = useState<{ text: string; url: string } | null>(null);
  const load = useCallback(async () => {
    try { const d = await call("/api/admin/users", "GET"); setUsers(d.users); setInvites(d.invites); } catch (e) { say((e as Error).message); }
  }, [say]);
  useEffect(() => { void load(); }, [load]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    try {
      const d = await call("/api/admin/invite", "POST", form);
      setLink({ text: d.sent ? `Invite emailed to ${form.email}. You can also send this link yourself:` : `Send this link to ${form.email} (on Slack or WhatsApp). It works once, for 3 days:`, url: d.link });
      setForm({ name: "", email: "", admin: false });
      void load();
    } catch (err) { say((err as Error).message); }
  }
  async function act(u: User, action: string) {
    let confirm: string | undefined;
    if (action === "delete") {
      const typed = window.prompt(`This deletes ${u.email} and everything in their space. Type their email to confirm.`);
      if (typed === null) return;
      confirm = typed.trim().toLowerCase();
    }
    try {
      const d = await call("/api/admin/users", "POST", { id: u.id, action, confirm });
      if (d.link) setLink({ text: d.sent ? `Reset link emailed to ${u.email}. Or send it yourself:` : `Send this reset link to ${u.email}. It works once, for 24 hours:`, url: d.link });
      else say("Done");
      void load();
    } catch (err) { say((err as Error).message); }
  }

  return (
    <>
      <div className="section-head"><h2>Accounts (admin)</h2><span className="hint">{users.length} people</span></div>
      <div className="answer" style={{ gap: 0 }}>
        <form onSubmit={invite} className="grid2" style={{ paddingBottom: 12 }}>
          <label className="field">Name<input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field">Work email<input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label className="row" style={{ fontSize: 13, gap: 6 }}><input type="checkbox" checked={form.admin} onChange={(e) => setForm({ ...form, admin: e.target.checked })} /> Make them an admin too</label>
          <div style={{ justifySelf: "end" }}><button className="btn primary">Send invite</button></div>
        </form>
        {link && (
          <div className="quote" style={{ maxHeight: "none", display: "flex", flexDirection: "column", gap: 8 }} data-testid="invite-link">
            <span>{link.text}</span>
            <code style={{ overflowWrap: "anywhere", fontSize: 12 }}>{link.url}</code>
            <div className="row">
              <button className="btn small" onClick={async () => { await navigator.clipboard.writeText(link.url); say("Link copied"); }}>Copy link</button>
              <button className="btn small ghosty" onClick={() => setLink(null)}>Done</button>
            </div>
          </div>
        )}
        {users.map((u) => (
          <div key={u.id} className="conn" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ minWidth: 0, flex: "1 1 200px" }}>
              <strong>{u.name ?? u.email}</strong>{u.is_admin && <span className="pill high" style={{ marginLeft: 6 }}>Admin</span>}
              {u.disabled && <span className="pill urgent" style={{ marginLeft: 6 }}>Disabled</span>}
              <div className="status-off">{u.email} · {u.last_login_at ? `last in ${new Date(u.last_login_at).toLocaleDateString("en-IN")}` : u.active ? "never signed in" : "no password yet"}</div>
            </div>
            <div className="row" style={{ gap: 4 }}>
              <button className="btn small" onClick={() => act(u, "reset_link")}>Reset password</button>
              <button className="btn small" onClick={() => act(u, "sign_out")}>Sign out everywhere</button>
              {u.disabled ? <button className="btn small" onClick={() => act(u, "enable")}>Enable</button> : <button className="btn small" onClick={() => act(u, "disable")}>Disable</button>}
              <button className="btn small" onClick={() => act(u, u.is_admin ? "remove_admin" : "make_admin")}>{u.is_admin ? "Remove admin" : "Make admin"}</button>
              <button className="btn small ghosty" style={{ color: "var(--danger)" }} onClick={() => act(u, "delete")}>Delete</button>
            </div>
          </div>
        ))}
        {invites.length > 0 && <div className="status-off" style={{ paddingTop: 12 }}>Invites not used yet</div>}
        {invites.map((i) => (
          <div key={i.id} className="conn">
            <div><strong>{i.name ?? i.email}</strong><div className="status-off">{i.email} · expires {new Date(i.expires_at).toLocaleString("en-IN")}</div></div>
            <button className="btn small ghosty" onClick={async () => { try { await call("/api/admin/invite", "DELETE", { id: i.id }); void load(); } catch (e) { say((e as Error).message); } }}>Cancel</button>
          </div>
        ))}
      </div>
    </>
  );
}

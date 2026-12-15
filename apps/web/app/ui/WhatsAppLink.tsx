"use client";
import { useCallback, useEffect, useState } from "react";

interface Bridge {
  wanted: boolean; status: string; phone: string | null; include_direct: boolean; error: string | null;
  qr_svg: string | null; groups: { jid: string; subject: string | null; watched: boolean }[];
}

const STATUS: Record<string, string> = {
  off: "Not linked", starting: "Connecting…", waiting_for_scan: "Scan the code with your phone",
  connected: "Linked", logged_out: "Unlinked from your phone", error: "Something went wrong",
};

async function post(body: unknown) {
  const res = await fetch("/api/whatsapp/bridge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not save");
}

/** Link your own WhatsApp (read-only) and pick which groups become tasks. */
export function WhatsAppLink({ say }: { say: (s: string) => void }) {
  const [b, setB] = useState<Bridge | null>(null);
  const [filter, setFilter] = useState("");
  const load = useCallback(async () => {
    const res = await fetch("/api/whatsapp/bridge");
    if (res.ok) setB(await res.json());
  }, []);
  useEffect(() => { void load(); }, [load]);
  const busy = b && b.wanted && b.status !== "connected";
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [busy, load]);

  const act = async (body: unknown, msg?: string) => { try { await post(body); if (msg) say(msg); await load(); } catch (e) { say((e as Error).message); } };
  if (!b) return null;
  const shown = b.groups.filter((g) => (g.subject ?? "").toLowerCase().includes(filter.toLowerCase()));
  const watched = b.groups.filter((g) => g.watched).length;

  return (
    <div className="conn" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <strong>WhatsApp groups (your own number)</strong>
          <div className="status-off">{STATUS[b.status] ?? b.status}{b.phone ? ` · +${b.phone}` : ""}{b.status === "connected" ? ` · reading ${watched} group${watched === 1 ? "" : "s"}` : ""}</div>
        </div>
        {b.wanted
          ? <button className="btn" onClick={() => act({ action: "unlink" }, "Unlinked")}>Unlink</button>
          : <button className="btn primary" onClick={() => act({ action: "link" })}>Link</button>}
      </div>
      {!b.wanted && (
        <div style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.5 }}>
          Read-only. Links like WhatsApp Web, so tasks can come from the groups you choose. It never sends, never marks messages as read and never shows you online. Messages stay on your server.
        </div>
      )}
      {b.status === "waiting_for_scan" && b.qr_svg && (
        <div className="row" style={{ alignItems: "flex-start", gap: 16 }}>
          <div aria-label="Pairing code" role="img" style={{ width: 200, height: 200, background: "#fff", borderRadius: 14, border: "1px solid var(--line)" }} dangerouslySetInnerHTML={{ __html: b.qr_svg.replace("<svg", '<svg width="100%" height="100%"') }} />
          <ol style={{ margin: 0, paddingLeft: 18, fontSize: 14, lineHeight: 1.6, flex: "1 1 200px" }}>
            <li>Open WhatsApp on your phone</li>
            <li>Settings, then Linked devices</li>
            <li>Link a device, and scan this code</li>
          </ol>
        </div>
      )}
      {b.error && b.status !== "connected" && <div style={{ fontSize: 12, color: "var(--muted)" }}>{b.error}</div>}
      {b.status === "connected" && (
        <>
          <label className="row" style={{ fontSize: 14, gap: 8 }}>
            <input type="checkbox" checked={b.include_direct} onChange={(e) => act({ include_direct: e.target.checked })} />
            Also read one-to-one chats
          </label>
          <input className="input" placeholder={`Search ${b.groups.length} groups`} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div style={{ maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column" }}>
            {shown.map((g) => (
              <label key={g.jid} className="row" style={{ justifyContent: "space-between", padding: "8px 2px", borderTop: "1px solid var(--line-soft)", fontSize: 14 }}>
                <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{g.subject ?? "Unnamed group"}</span>
                <input type="checkbox" aria-label={`Read ${g.subject ?? "group"}`} checked={g.watched} onChange={(e) => act({ jid: g.jid, watched: e.target.checked })} />
              </label>
            ))}
            {shown.length === 0 && <div className="status-off" style={{ padding: 8 }}>No groups found yet.</div>}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>Only ticked groups are read. Everything else is ignored and never stored.</div>
        </>
      )}
    </div>
  );
}

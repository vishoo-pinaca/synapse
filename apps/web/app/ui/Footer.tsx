"use client";
import { Icon } from "./Icon";
import type { Connection } from "./model";
import type { Theme } from "./theme";

const PROVIDER: Record<string, string> = { google: "Gmail", slack: "Slack", whatsapp: "WhatsApp bot" };

/** Quiet status line: which tools are connected, how fresh the data is, and the display settings. */
export function Footer({ workspace, connections, lastSync, syncing, online, tz, onRefresh, onShortcuts, theme, onTheme }: {
  workspace: string; connections: Connection[]; lastSync: Date | null; syncing: boolean; online: boolean; tz: string;
  onRefresh: () => void; onShortcuts: () => void; theme: Theme; onTheme: (t: Theme) => void;
}) {
  // One dot per tool; a tool with several accounts is "bad" if any of them needs reconnecting.
  const tools = [...new Set(connections.map((c) => c.provider))].map((p) => ({ name: PROVIDER[p] ?? p, bad: connections.some((c) => c.provider === p && c.status === "reconnect") }));
  const time = lastSync ? new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(lastSync) : null;
  return (
    <footer className="foot">
      <div className="foot-inner">
        <span className="foot-brand"><span className="brand">Syn<b>apse</b></span>{workspace && <span> · {workspace}</span>}</span>
        {tools.length > 0 && (
          <span className="foot-conns">
            {tools.map((t) => <span key={t.name} className="foot-conn"><span className={`conn-dot ${t.bad ? "bad" : ""}`} aria-hidden="true" />{t.name}<span className="sr-only">{t.bad ? " needs reconnecting" : " connected"}</span></span>)}
          </span>
        )}
        <span className="foot-sync">
          <span role="status">{!online ? "Offline. Showing what was last loaded." : syncing && !time ? "Loading…" : time ? `Updated ${time}` : "Not loaded yet"}</span>
          <button className={`icon-btn mini ${syncing ? "spin" : ""}`} aria-label="Refresh now" title="Refresh now (R)" disabled={syncing || !online} onClick={onRefresh}><Icon name="refresh" size={15} /></button>
        </span>
        <span className="foot-end">
          <button className="link-btn" onClick={onShortcuts}>Shortcuts <kbd aria-hidden="true">?</kbd></button>
          <span className="seg" role="group" aria-label="Theme">
            {(["system", "light", "dark"] as Theme[]).map((t) => (
              <button key={t} aria-pressed={theme === t} onClick={() => onTheme(t)}>{t === "system" ? "System" : t === "light" ? "Light" : "Dark"}</button>
            ))}
          </span>
          <span>Private to you</span>
        </span>
      </div>
    </footer>
  );
}

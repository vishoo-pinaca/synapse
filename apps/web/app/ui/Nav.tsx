"use client";
import { useMemo, useState } from "react";
import { Icon } from "./Icon";
import { MenuButton } from "./Menu";
import { dueLabel, originLabel, STATUS_LABEL, type Task } from "./model";
import type { Theme } from "./theme";
import type { Tab } from "./useUrlState";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "today", label: "Today", icon: "today" },
  { id: "board", label: "Board", icon: "board" },
  { id: "inbox", label: "Review", icon: "inbox" },
  { id: "ask", label: "Ask", icon: "sparkle" },
  { id: "apps", label: "Apps", icon: "apps" },
];

export interface NavUser { name: string; email: string; workspace: string }

/** Top bar: brand, the five views, search, new task and the account menu. On phones the views drop to a bottom bar. */
export function Nav({ tab, onTab, reviewCount, tasks, tz, onOpenTask, onCapture, user, theme, onTheme, onShortcuts, searchRef }: {
  tab: Tab; onTab: (t: Tab) => void; reviewCount: number; tasks: Task[]; tz: string;
  onOpenTask: (id: string) => void; onCapture: () => void; user: NavUser;
  theme: Theme; onTheme: (t: Theme) => void; onShortcuts: () => void; searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <header className="nav">
      <div className="nav-inner">
        <button className="brand" onClick={() => onTab("today")} aria-label="Synapse, go to Today">Syn<b>apse</b></button>
        <nav className="tabs" role="tablist" aria-label="Views">
          {TABS.map((t) => (
            <button key={t.id} className="tab" role="tab" aria-selected={tab === t.id} onClick={() => onTab(t.id)}>
              <Icon name={t.icon} size={20} />
              <span>{t.label}</span>
              {t.id === "inbox" && reviewCount > 0 && <span className="badge">{reviewCount}</span>}
            </button>
          ))}
        </nav>
        <div className="nav-right">
          <Search tasks={tasks} tz={tz} onOpen={onOpenTask} inputRef={searchRef} />
          <button className="btn primary small nav-new" onClick={onCapture}><Icon name="plus" size={16} /><span>New task</span></button>
          <MenuButton label="Account" className="avatar" button={<span aria-hidden="true">{(user.name || user.email).slice(0, 1).toUpperCase()}</span>}>
            {(close) => (
              <>
                <div className="menu-head">
                  <strong>{user.name}</strong>
                  <span>{user.email}</span>
                  {user.workspace && <span>{user.workspace}</span>}
                </div>
                <div className="menu-sep" role="separator" />
                <button role="menuitem" className="menu-item" onClick={() => { close(); onTab("apps"); }}>Apps and people</button>
                <button role="menuitem" className="menu-item" onClick={() => { close(); onShortcuts(); }}>Keyboard shortcuts<kbd>?</kbd></button>
                <div className="menu-label" id="theme-label">Theme</div>
                <div className="menu-row" role="group" aria-labelledby="theme-label">
                  {(["system", "light", "dark"] as Theme[]).map((t) => (
                    <button key={t} role="menuitemradio" aria-checked={theme === t} className="opt" onClick={() => onTheme(t)}>{t === "system" ? "System" : t === "light" ? "Light" : "Dark"}</button>
                  ))}
                </div>
                <div className="menu-sep" role="separator" />
                <form action="/api/auth/logout" method="post">
                  <button role="menuitem" className="menu-item" type="submit">Sign out</button>
                </form>
              </>
            )}
          </MenuButton>
        </div>
      </div>
    </header>
  );
}

const haystack = (t: Task) => [t.title, t.details, t.from_name, t.owner_name, originLabel(t), t.tags.join(" ")].filter(Boolean).join(" ").toLowerCase();

/** Type to find any task by its words, who it is from or where it came from. Arrow keys and Enter open it. */
function Search({ tasks, tz, onOpen, inputRef }: { tasks: Task[]; tz: string; onOpen: (id: string) => void; inputRef: React.RefObject<HTMLInputElement | null> }) {
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [at, setAt] = useState(0);
  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return tasks.filter((t) => t.status !== "dismissed" && words.every((w) => haystack(t).includes(w))).slice(0, 8);
  }, [q, tasks]);
  const open = focused && q.trim().length > 0;
  const pick = (t: Task) => { setQ(""); inputRef.current?.blur(); onOpen(t.id); };

  return (
    <div className="search" role="search">
      <Icon name="search" size={16} />
      <input ref={inputRef} type="search" role="combobox" aria-label="Search tasks" aria-expanded={open} aria-controls="search-results" aria-autocomplete="list"
        aria-activedescendant={open && results[at] ? `search-opt-${at}` : undefined}
        placeholder="Search tasks" autoComplete="off" value={q}
        onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, results.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter" && results[at]) { e.preventDefault(); pick(results[at]); }
          else if (e.key === "Escape") { if (q) setQ(""); else inputRef.current?.blur(); }
        }} />
      <kbd aria-hidden="true">/</kbd>
      {open && (
        <ul id="search-results" className="menu search-results" role="listbox" aria-label="Matching tasks">
          {results.length === 0 && <li className="menu-empty" role="option" aria-selected={false} aria-disabled="true">No task matches “{q.trim()}”.</li>}
          {results.map((t, i) => (
            // Mouse down, not click: the input must not lose focus (and close the list) before the choice registers.
            <li key={t.id} id={`search-opt-${i}`} role="option" aria-selected={i === at} className="menu-item" onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); pick(t); }}>
              <span className="result-title">{t.title}</span>
              <span className="result-meta">{[STATUS_LABEL[t.status], dueLabel(t.due_at, tz), originLabel(t)].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

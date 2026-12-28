"use client";
import { useEffect, useRef } from "react";
import { Icon } from "./Icon";

export const SHORTCUTS: [string, string][] = [
  ["/", "Search tasks"],
  ["N", "New task"],
  ["1", "Today"],
  ["2", "Board"],
  ["3", "Review"],
  ["4", "Ask"],
  ["5", "Apps"],
  ["R", "Refresh now"],
  ["?", "Show this list"],
  ["Esc", "Close what is open"],
];

/**
 * Single-key shortcuts. Off while typing, while a modifier is held (so browser
 * shortcuts keep working) and whenever `enabled` is false (a sheet is open).
 */
export function useShortcuts(enabled: boolean, keys: Record<string, () => void>) {
  const ref = useRef(keys);
  ref.current = keys;
  useEffect(() => {
    if (!enabled) return;
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      const fn = ref.current[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [enabled]);
}

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Keyboard shortcuts" style={{ height: "auto", bottom: "auto" }}>
        <div className="sheet-head"><strong>Keyboard shortcuts</strong><button ref={close} className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
        <div className="sheet-body">
          <dl className="keys">
            {SHORTCUTS.map(([k, what]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>)}
          </dl>
          <div className="note">Shortcuts pause while you are typing.</div>
        </div>
      </div>
    </>
  );
}

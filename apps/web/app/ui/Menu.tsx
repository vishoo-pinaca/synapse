"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * A button that opens a small menu next to itself. The menu is drawn at the top
 * of the page (not inside the button's parent), so scrolling columns cannot clip
 * it and a click inside it never reaches the card underneath.
 */
export function MenuButton({ label, className, button, width = 248, children }: {
  label: string; className?: string; button: React.ReactNode; width?: number;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => { setOpen(false); btn.current?.focus(); }, []);

  function toggle() {
    if (open) { setOpen(false); return; }
    const r = btn.current!.getBoundingClientRect();
    const w = Math.min(width, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    const below = window.innerHeight - r.bottom;
    // Open upward when there is little room below and more above.
    setPos(below < 340 && r.top > below
      ? { left, width: w, bottom: window.innerHeight - r.top + 6, maxHeight: r.top - 16 }
      : { left, width: w, top: r.bottom + 6, maxHeight: below - 16 });
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const items = () => [...(menu.current?.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]") ?? [])];
    items()[0]?.focus();
    const down = (e: PointerEvent) => { const t = e.target as Node; if (!menu.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); return; } // only the menu closes, not the sheet behind it
      if (e.key === "Tab") { setOpen(false); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const all = items();
      const i = all.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
      all[next]?.focus();
    };
    const away = (e: Event) => { if (!menu.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [open, close]);

  // React events bubble through portals, so stop them here: the menu may sit inside a clickable, draggable card.
  const stop = { onClick: (e: React.SyntheticEvent) => e.stopPropagation(), onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation(), onKeyDown: (e: React.SyntheticEvent) => e.stopPropagation() };

  return (
    <>
      <button ref={btn} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
        onPointerDown={stop.onPointerDown} onClick={(e) => { e.stopPropagation(); toggle(); }}>
        {button}
      </button>
      {open && createPortal(
        <div ref={menu} className="menu" role="menu" aria-label={label} style={pos} {...stop}>{children(close)}</div>,
        document.body,
      )}
    </>
  );
}

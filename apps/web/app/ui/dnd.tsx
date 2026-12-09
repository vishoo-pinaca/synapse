"use client";
// Small drag-and-drop engine on pointer events: mouse, pen and touch.
// - Mouse/pen: drag starts after moving 5px.
// - Touch: press and hold 180ms (so normal scrolling still works), or drag the grip at once.
// Lists register as containers; items carry data-dnd-id. While dragging, the
// source item is hidden and a placeholder shows where it will land.
import { useCallback, useEffect, useRef, useState } from "react";

export interface DropResult { id: string; from: string; to: string; index: number }
export interface DragState { id: string; from: string; over: string | null; index: number; height: number }

type Ctx = {
  state: DragState | null;
  itemProps: (id: string, container: string) => {
    "data-dnd-id": string;
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    className: string;
    style?: React.CSSProperties;
  };
  gripProps: (id: string, container: string) => { onPointerDown: (e: React.PointerEvent<HTMLElement>) => void };
  containerRef: (container: string) => (el: HTMLElement | null) => void;
};

const HOLD_MS = 180;
const MOVE_PX = 5;

export function useDnd(onDrop: (r: DropResult) => void): Ctx {
  const [state, setState] = useState<DragState | null>(null);
  const stateRef = useRef<DragState | null>(null);
  const containers = useRef(new Map<string, HTMLElement>());
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const refCache = useRef(new Map<string, (el: HTMLElement | null) => void>());

  const set = (s: DragState | null) => { stateRef.current = s; setState(s); };

  const containerRef = useCallback((name: string) => {
    let fn = refCache.current.get(name);
    if (!fn) {
      fn = (el: HTMLElement | null) => { if (el) containers.current.set(name, el); else containers.current.delete(name); };
      refCache.current.set(name, fn);
    }
    return fn;
  }, []);

  const begin = useCallback((e: React.PointerEvent<HTMLElement>, id: string, from: string, immediate: boolean) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const target = (e.target as HTMLElement);
    if (!immediate && target.closest("button, a, input, select, textarea, [data-no-drag]")) return;
    const source = (e.currentTarget as HTMLElement).closest("[data-dnd-id]") as HTMLElement | null;
    if (!source) return;
    const pointerId = e.pointerId;
    const startX = e.clientX, startY = e.clientY;
    let lastX = startX, lastY = startY;
    let started = false;
    let ghost: HTMLElement | null = null;
    let offX = 0, offY = 0;
    let raf = 0;
    const touch = e.pointerType === "touch";
    let holdTimer: ReturnType<typeof setTimeout> | null = null;

    const preventTouchScroll = (ev: TouchEvent) => { if (started) ev.preventDefault(); };

    const locate = (x: number, y: number) => {
      const s = stateRef.current;
      if (!s) return;
      let over: string | null = null;
      for (const [name, el] of containers.current) {
        const r = el.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top - 8 && y <= r.bottom + 8) { over = name; break; }
      }
      let index = 0;
      if (over) {
        const el = containers.current.get(over)!;
        const items = [...el.querySelectorAll<HTMLElement>(":scope > [data-dnd-id]")].filter((n) => n.dataset.dndId !== id);
        for (const it of items) {
          const r = it.getBoundingClientRect();
          if (y > r.top + r.height / 2) index++;
        }
      }
      if (over !== s.over || index !== s.index) set({ ...s, over, index });
    };

    const autoScroll = () => {
      if (!started) return;
      const edge = 70;
      if (lastY < edge) window.scrollBy(0, -Math.ceil((edge - lastY) / 5));
      else if (lastY > window.innerHeight - edge) window.scrollBy(0, Math.ceil((lastY - (window.innerHeight - edge)) / 5));
      const scroller = document.elementFromPoint(lastX, lastY)?.closest<HTMLElement>("[data-dnd-scroll]");
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (lastX < r.left + edge) scroller.scrollLeft -= Math.ceil((r.left + edge - lastX) / 4);
        else if (lastX > r.right - edge) scroller.scrollLeft += Math.ceil((lastX - (r.right - edge)) / 4);
      }
      locate(lastX, lastY);
      raf = requestAnimationFrame(autoScroll);
    };

    const start = () => {
      if (started) return;
      started = true;
      const r = source.getBoundingClientRect();
      offX = startX - r.left; offY = startY - r.top;
      ghost = source.cloneNode(true) as HTMLElement;
      ghost.classList.add("ghost");
      ghost.removeAttribute("data-dnd-id");
      Object.assign(ghost.style, { width: `${r.width}px`, left: "0px", top: "0px", transform: `translate(${lastX - offX}px, ${lastY - offY}px) rotate(1.5deg)` });
      document.body.appendChild(ghost);
      document.body.classList.add("is-dragging");
      if (navigator.vibrate && touch) navigator.vibrate(12);
      const el = containers.current.get(from);
      const siblings = el ? [...el.querySelectorAll<HTMLElement>(":scope > [data-dnd-id]")] : [];
      set({ id, from, over: from, index: Math.max(0, siblings.indexOf(source)), height: r.height });
      raf = requestAnimationFrame(autoScroll);
    };

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      lastX = ev.clientX; lastY = ev.clientY;
      if (!started) {
        const dist = Math.hypot(lastX - startX, lastY - startY);
        if (touch && !immediate) { if (dist > 8) cleanup(); return; } // finger is scrolling, not holding
        if (dist >= MOVE_PX) start(); else return;
      }
      if (ghost) ghost.style.transform = `translate(${lastX - offX}px, ${lastY - offY}px) rotate(1.5deg)`;
      locate(lastX, lastY);
    };

    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const s = stateRef.current;
      const wasStarted = started;
      cleanup();
      if (!wasStarted) return;
      // Swallow the click that follows a drag so the card does not open.
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0); // the click, if any, comes in this same task
      if (s && s.over) onDropRef.current({ id: s.id, from: s.from, to: s.over, index: s.index });
    };

    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) cleanup(); };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") cleanup(); };

    function cleanup() {
      if (holdTimer) clearTimeout(holdTimer);
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("touchmove", preventTouchScroll);
      window.removeEventListener("keydown", key);
      ghost?.remove();
      document.body.classList.remove("is-dragging");
      if (started) set(null);
      started = false;
    }

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("touchmove", preventTouchScroll, { passive: false });
    window.addEventListener("keydown", key);
    if (immediate) { e.preventDefault(); if (touch) start(); }
    else if (touch) holdTimer = setTimeout(start, HOLD_MS);
  }, []);

  useEffect(() => () => document.body.classList.remove("is-dragging"), []);

  const itemProps = useCallback((id: string, container: string) => ({
    "data-dnd-id": id,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => begin(e, id, container, false),
    className: "",
    style: stateRef.current?.id === id ? { display: "none" } : undefined,
  }), [begin]);

  const gripProps = useCallback((id: string, container: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { e.stopPropagation(); begin(e, id, container, true); },
  }), [begin]);

  return { state, itemProps, gripProps, containerRef };
}

/** Renders items with the drop placeholder slotted in where the dragged item would land. */
// The dragged item stays mounted (hidden) so touch events keep flowing to it.
export function withPlaceholder<T extends { id: string }>(items: T[], container: string, s: DragState | null): (T | "placeholder")[] {
  if (!s || s.over !== container) return items;
  const visible = items.filter((t) => t.id !== s.id);
  const out: (T | "placeholder")[] = [...items];
  const before = visible[s.index];
  const at = before ? out.indexOf(before) : out.length;
  out.splice(at, 0, "placeholder");
  return out;
}

/** Moves an id inside an ordered id list to a new index (index counted without the item). */
export function placeAt(ids: string[], id: string, index: number): string[] {
  const rest = ids.filter((x) => x !== id);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, id);
  return rest;
}

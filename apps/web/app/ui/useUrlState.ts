"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export type Tab = "today" | "board" | "inbox" | "ask" | "apps";
export type Area = "all" | "work" | "personal";
export type Due = "" | "overdue" | "today" | "week" | "none";
export type Sort = "" | "priority" | "newest";

/** What the address bar remembers: the view, the open task and the filters. */
export interface UrlState {
  view: Tab;
  area: Area;
  task: string | null;
  source: string;
  priority: string;
  owner: string; // "", "me" or a person id
  due: Due;
  sort: Sort;
}

export const URL_DEFAULTS: UrlState = { view: "today", area: "all", task: null, source: "", priority: "", owner: "", due: "", sort: "" };

const TABS: Tab[] = ["today", "board", "inbox", "ask", "apps"];
const pick = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

function parse(search: string): UrlState {
  const q = new URLSearchParams(search);
  return {
    view: pick(q.get("view"), TABS, "today"),
    area: pick(q.get("area"), ["all", "work", "personal"] as const, "all"),
    task: q.get("task") || null,
    source: (q.get("source") ?? "").slice(0, 40),
    priority: pick(q.get("priority"), ["", "urgent", "high", "medium", "low"] as const, ""),
    owner: (q.get("owner") ?? "").slice(0, 64),
    due: pick(q.get("due"), ["", "overdue", "today", "week", "none"] as const, ""),
    sort: pick(q.get("sort"), ["", "priority", "newest"] as const, ""),
  };
}

function toSearch(s: UrlState): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(s)) if (v && v !== URL_DEFAULTS[k as keyof UrlState]) q.set(k, v);
  return q.toString();
}

/**
 * View, open task and filters, kept in the query string so refresh, back/forward
 * and copied links all land on the same screen. "push" adds a history entry
 * (a view change, opening a task); "replace" does not (filters).
 */
export function useUrlState(): [UrlState, (patch: Partial<UrlState>, mode?: "push" | "replace") => void] {
  const [state, setState] = useState<UrlState>(URL_DEFAULTS);
  const ref = useRef(state);

  useEffect(() => {
    const read = () => { const next = parse(window.location.search); ref.current = next; setState(next); };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  const set = useCallback((patch: Partial<UrlState>, mode: "push" | "replace" = "replace") => {
    const next = { ...ref.current, ...patch };
    ref.current = next;
    setState(next);
    const qs = toSearch(next);
    const url = window.location.pathname + (qs ? `?${qs}` : "");
    if (url === window.location.pathname + window.location.search) return;
    if (mode === "push") window.history.pushState(null, "", url); else window.history.replaceState(null, "", url);
  }, []);

  return [state, set];
}

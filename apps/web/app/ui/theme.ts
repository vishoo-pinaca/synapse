"use client";
import { useCallback, useEffect, useState } from "react";
import { THEME_KEY } from "./theme-script";

export type Theme = "system" | "light" | "dark";

function read(): Theme {
  try { const t = localStorage.getItem(THEME_KEY); return t === "light" || t === "dark" ? t : "system"; } catch { return "system"; }
}

function apply(t: Theme) {
  const dark = t === "dark" || (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** The saved choice ("system" when none), and a setter that applies it at once. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, set] = useState<Theme>("system");
  useEffect(() => {
    set(read());
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => { if (read() === "system") apply("system"); };
    mq.addEventListener("change", follow);
    return () => mq.removeEventListener("change", follow);
  }, []);
  const setTheme = useCallback((t: Theme) => {
    try { if (t === "system") localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, t); } catch { /* private mode: applies for this visit only */ }
    apply(t);
    set(t);
  }, []);
  return [theme, setTheme];
}

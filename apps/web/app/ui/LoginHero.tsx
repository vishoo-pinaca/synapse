"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

/**
 * The sign-in illustration: a photo layer (the figure under a cloud) with live
 * bubbles on top. Popping a bubble sends a task into the "Unified Task List"
 * card, which is the product in one gesture: every ask, turned into a task.
 */
interface Bubble {
  id: string; label: string; icon: string; tone: string;
  logo?: string;          // the service's own logo (in public/logos), shown instead of the line icon
  x: number; y: number;   // position in the panel, in percent
  mx?: number; my?: number; // position on small panels, when it differs
  depth: number;          // how far it drifts with the pointer
  tasks: string[];        // what popping it adds, in turn
  small?: boolean;        // hidden on small panels to avoid crowding
}

const BUBBLES: Bubble[] = [
  { id: "slack", label: "Slack asks", icon: "hash", tone: "slack", logo: "/logos/slack.svg", x: 5, y: 17, depth: 14, tasks: ["Send the deck to Priya", "Review Q3 numbers", "Unblock Rohit on pricing"] },
  { id: "gmail", label: "Gmail threads", icon: "mail", tone: "gmail", logo: "/logos/gmail.svg", x: 58, y: 11, depth: 20, tasks: ["Reply to the vendor quote", "Confirm Friday's call", "Sign the pilot agreement"] },
  { id: "whatsapp", label: "WhatsApp chats", icon: "chat", tone: "whatsapp", logo: "/logos/whatsapp.svg", x: 6, y: 78, mx: 4, my: 54, depth: 16, tasks: ["Call Mom at 7", "Book dinner for Saturday", "Pay the vendor invoice"] },
  { id: "priority", label: "Tasks prioritized", icon: "checkbox", tone: "blue", x: 18, y: 64, depth: 9, tasks: ["Today's top three, ranked"], small: true },
  { id: "agentic", label: "Agentic follow-ups", icon: "chat", tone: "amber", x: 31, y: 71, depth: 11, tasks: ["Follow-up drafted for you"], small: true },
];

const RESPAWN_MS = 2600;
const SPARKS = [0, 45, 90, 135, 180, 225, 270, 315];

interface Flight { key: number; text: string; tone: string; x: number; y: number; dx: number; dy: number }

export function LoginHero() {
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [popped, setPopped] = useState<Record<string, boolean>>({});
  const [turn, setTurn] = useState<Record<string, number>>({});
  const [flights, setFlights] = useState<Flight[]>([]);
  const [count, setCount] = useState(0);
  const [last, setLast] = useState<string | null>(null);
  const [pulse, setPulse] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const nextKey = useRef(0);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const land = useCallback((text: string) => { setCount((n) => n + 1); setLast(text); setPulse((n) => n + 1); }, []);

  function pop(b: Bubble, el: HTMLElement) {
    if (popped[b.id]) return;
    const text = b.tasks[(turn[b.id] ?? 0) % b.tasks.length];
    setPopped((p) => ({ ...p, [b.id]: true }));
    setTurn((t) => ({ ...t, [b.id]: (t[b.id] ?? 0) + 1 }));
    timers.current.push(setTimeout(() => setPopped((p) => ({ ...p, [b.id]: false })), RESPAWN_MS));

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const box = root.current?.getBoundingClientRect();
    const to = list.current?.getBoundingClientRect();
    if (still || !box || !to) { land(text); return; }
    // The task flies from the bubble's centre to the list card.
    const from = el.getBoundingClientRect();
    const x = from.left + from.width / 2 - box.left, y = from.top + from.height / 2 - box.top;
    setFlights((f) => [...f, { key: nextKey.current++, text, tone: b.tone, x, y, dx: to.left + to.width / 2 - box.left - x, dy: to.top + to.height / 2 - box.top - y }]);
  }

  // Bubbles and the photo drift a little with the pointer, each at its own depth.
  useEffect(() => {
    const el = root.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !window.matchMedia("(hover: hover)").matches) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--px", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
        el.style.setProperty("--py", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      });
    };
    const leave = () => { cancelAnimationFrame(raf); el.style.setProperty("--px", "0"); el.style.setProperty("--py", "0"); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => { cancelAnimationFrame(raf); el.removeEventListener("pointermove", move); el.removeEventListener("pointerleave", leave); };
  }, []);

  return (
    <div ref={root} className="splash" role="group" aria-label="Illustration. Pop a bubble to turn it into a task.">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed local file; the CSS sizes and masks it */}
      <img className="hero-img" src="/login-hero.webp" alt="" width={1627} height={400} draggable={false} />
      <div className="hero-stars" aria-hidden="true" />

      {BUBBLES.map((b, i) => (
        <div key={b.id} className={`bubble-slot ${b.small ? "small-hide" : ""}`} style={{ "--x": `${b.x}%`, "--y": `${b.y}%`, "--mx": `${b.mx ?? b.x}%`, "--my": `${b.my ?? b.y}%`, "--d": b.depth, "--i": i } as React.CSSProperties}>
          <button type="button" className={`bubble tone-${b.tone} ${popped[b.id] ? "popped" : ""}`} disabled={!!popped[b.id]}
            aria-label={`${b.label}. Pop to turn it into a task.`} onClick={(e) => pop(b, e.currentTarget)}>
            <span className="bubble-icon">
              {/* eslint-disable-next-line @next/next/no-img-element -- small fixed local SVGs */}
              {b.logo ? <img src={b.logo} alt="" width={16} height={16} draggable={false} /> : <Icon name={b.icon} size={14} />}
            </span>
            {b.label}
          </button>
          {popped[b.id] && (
            <span className={`burst tone-${b.tone}`} aria-hidden="true">
              <i className="ring" />
              {SPARKS.map((a) => <i key={a} className="spark" style={{ "--a": `${a}deg` } as React.CSSProperties} />)}
            </span>
          )}
        </div>
      ))}

      {flights.map((f) => (
        <span key={f.key} className={`flight tone-${f.tone}`} aria-hidden="true"
          style={{ left: f.x, top: f.y, "--dx": `${f.dx}px`, "--dy": `${f.dy}px` } as React.CSSProperties}
          onAnimationEnd={() => { setFlights((all) => all.filter((x) => x.key !== f.key)); land(f.text); }}>
          <Icon name="checkbox" size={13} />{f.text}
        </span>
      ))}

      <div ref={list} className="hero-list" style={{ "--d": 6 } as React.CSSProperties}>
        <div key={pulse} className={`hero-list-card ${pulse ? "pulse" : ""}`}>
          <Icon name="clipboard" size={18} />
          <div>
            <div className="hero-list-title"><strong>Unified Task List</strong><span> · {count === 0 ? "Synapse" : `${count} ${count === 1 ? "task" : "tasks"}`}</span></div>
            <div className="hero-list-last" role="status">{last ? `Added: ${last}` : "Pop a bubble to add a task"}</div>
          </div>
        </div>
      </div>

      <div className="hero-caption"><span className="logo">Syn<b>apse</b></span><span className="tag">Every ask, turned into a task</span></div>
    </div>
  );
}

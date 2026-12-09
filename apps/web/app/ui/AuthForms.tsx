"use client";
import { useEffect, useState } from "react";

async function post(path: string, body: unknown) {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error ?? "Something went wrong");
  return d;
}

function Shell({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <main className="main narrow" style={{ paddingTop: "12vh", display: "flex", flexDirection: "column", gap: 16, maxWidth: 420 }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: "#2F4FD8", letterSpacing: "0.02em" }}>Synapse</div>
      <h1 style={{ fontSize: 28 }}>{title}</h1>
      {sub && <p style={{ margin: 0, color: "#3D414A", fontSize: 15, lineHeight: 1.5 }}>{sub}</p>}
      {children}
    </main>
  );
}

const Err = ({ text }: { text: string | null }) => (text ? <div role="alert" style={{ color: "#B42318", fontSize: 14 }}>{text}</div> : null);

export function Login() {
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setNote(null); setBusy(true);
    try {
      if (mode === "login") { await post("/api/auth/login", { email, password }); window.location.href = "/"; return; }
      setNote((await post("/api/auth/forgot", { email })).message);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <Shell title={mode === "login" ? "Sign in" : "Reset your password"} sub={mode === "login" ? "Every task from email, Slack and WhatsApp, in one private list." : "We will email you a link to choose a new password."}>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <label className="field">Work email<input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        {mode === "login" && <label className="field">Password<input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>}
        <Err text={err} />
        {note && <div role="status" style={{ fontSize: 14, color: "#027A48" }}>{note}</div>}
        <button className="btn primary" style={{ height: 46, justifyContent: "center" }} disabled={busy}>{busy ? "One moment…" : mode === "login" ? "Sign in" : "Send reset link"}</button>
      </form>
      <button className="btn ghosty" style={{ alignSelf: "flex-start", padding: 0 }} onClick={() => { setMode(mode === "login" ? "forgot" : "login"); setErr(null); setNote(null); }}>
        {mode === "login" ? "Forgot your password?" : "Back to sign in"}
      </button>
      <p style={{ fontSize: 13, color: "#5B606B", margin: 0 }}>No account? Ask your admin for an invite.</p>
    </Shell>
  );
}

function useHashToken() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    setToken(window.location.hash.slice(1) || "");
    // Keep the secret out of history and screenshots once read.
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return token;
}

function PasswordForm({ kind }: { kind: "invite" | "reset" }) {
  const token = useHashToken();
  const [info, setInfo] = useState<{ email: string; name?: string | null } | null>(null);
  const [dead, setDead] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const api = kind === "invite" ? "/api/auth/accept" : "/api/auth/reset";
  useEffect(() => {
    if (token === null) return;
    if (!token) { setDead("This link is incomplete. Open it again from the email."); return; }
    fetch(`${api}?token=${encodeURIComponent(token)}`).then(async (r) => {
      const d = await r.json();
      if (r.ok) { setInfo(d); setName(d.name ?? ""); } else setDead(d.error);
    });
  }, [token, api]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (pw !== pw2) { setErr("The two passwords are different"); return; }
    setBusy(true);
    try { await post(api, { token, name, password: pw }); window.location.href = "/"; return; } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  if (dead) return <Shell title="This link does not work" sub={dead}><a className="btn" href="/">Go to sign in</a></Shell>;
  if (!info) return <Shell title="One moment…" />;
  return (
    <Shell title={kind === "invite" ? "Welcome to Synapse" : "Choose a new password"} sub={kind === "invite" ? `Set up your account for ${info.email}. Your space is private to you.` : `For ${info.email}. You will be signed out everywhere else.`}>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <input type="email" autoComplete="username" value={info.email} readOnly hidden />
        {kind === "invite" && <label className="field">Your name<input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></label>}
        <label className="field">New password (at least 10 characters)<input className="input" type="password" autoComplete="new-password" required minLength={10} value={pw} onChange={(e) => setPw(e.target.value)} /></label>
        <label className="field">Type it again<input className="input" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
        <Err text={err} />
        <button className="btn primary" style={{ height: 46, justifyContent: "center" }} disabled={busy}>{busy ? "One moment…" : kind === "invite" ? "Create my account" : "Save and sign in"}</button>
      </form>
    </Shell>
  );
}

export const AcceptInvite = () => <PasswordForm kind="invite" />;
export const ResetPassword = () => <PasswordForm kind="reset" />;

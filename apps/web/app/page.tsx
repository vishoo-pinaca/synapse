// Interim status page for phase 1 testing: sign-in, connections, and what the
// pipeline has produced. The designed screens replace this next.
import { withWorkspace } from "@ftm/db";
import { getSession } from "../lib/session";

export const dynamic = "force-dynamic";

const page: React.CSSProperties = { fontFamily: "Inter, system-ui, sans-serif", background: "#F6F6F3", minHeight: "100vh", color: "#15171C" };
const wrap: React.CSSProperties = { maxWidth: 560, margin: "0 auto", padding: "28px 20px", display: "flex", flexDirection: "column", gap: 16 };
const card: React.CSSProperties = { background: "#FFFFFF", border: "1px solid #E3E3DE", borderRadius: 14, padding: 14 };
const button: React.CSSProperties = { display: "inline-flex", alignItems: "center", height: 44, padding: "0 16px", borderRadius: 10, background: "#2F4FD8", color: "#FFFFFF", fontWeight: 600, fontSize: 14, textDecoration: "none", border: "none" };

export default async function Home() {
  const session = await getSession();
  if (!session) {
    return (
      <main style={page}>
        <div style={wrap}>
          <h1 style={{ margin: 0, fontSize: 28 }}>Task Manager</h1>
          <p style={{ margin: 0, color: "#3D414A" }}>Every task from Gmail, Slack and WhatsApp in one place.</p>
          <div><a href="/api/auth/google/start" style={button}>Sign in with Google</a></div>
        </div>
      </main>
    );
  }

  const data = await withWorkspace(session.workspaceId, async (db) => {
    const conns = (await db.query(`SELECT provider, account_ref, config FROM connections WHERE status = 'active' ORDER BY provider`)).rows;
    const counts = (await db.query(
      `SELECT status, count(*)::int AS n FROM raw_messages WHERE created_at > now() - interval '24 hours' GROUP BY status`,
    )).rows as { status: string; n: number }[];
    const tasks = (await db.query(
      `SELECT t.title, t.status, t.source, t.source_link, t.due_at, t.priority, p.name AS owner
         FROM tasks t LEFT JOIN people p ON p.id = t.owner_id
        WHERE t.status NOT IN ('done', 'dismissed')
        ORDER BY t.status = 'suggested' DESC, t.due_at NULLS LAST, t.created_at DESC LIMIT 50`,
    )).rows;
    return { conns, counts, tasks };
  });

  const google = data.conns.find((c) => c.provider === "google");
  const slack = data.conns.find((c) => c.provider === "slack");
  const n = (s: string) => data.counts.find((c) => c.status === s)?.n ?? 0;

  return (
    <main style={page}>
      <div style={wrap}>
        <h1 style={{ margin: 0, fontSize: 28 }}>Setup and test</h1>

        <section style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Connections</h2>
          <div>Google: {google ? `connected as ${google.account_ref}` : "not connected"}</div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span>Slack: {slack ? `connected to ${slack.config.team_name ?? slack.account_ref}` : "not connected"}</span>
            {!slack && <a href="/api/auth/slack/start" style={button}>Connect Slack</a>}
          </div>
        </section>

        <section style={card}>
          <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Last 24 hours</h2>
          <div style={{ color: "#3D414A", fontSize: 14 }}>
            {n("processed")} turned into tasks, {n("filtered")} filtered as noise, {n("pending")} waiting, {n("error")} failed
          </div>
        </section>

        <section style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Open tasks ({data.tasks.length})</h2>
          {data.tasks.length === 0 && <div style={{ color: "#5B606B", fontSize: 14 }}>Nothing yet. New Gmail and Slack messages are checked every 2 minutes.</div>}
          {data.tasks.map((t, i) => (
            <div key={i} style={{ borderTop: "1px solid #EFEFEA", paddingTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ fontWeight: 500 }}>
                {t.status === "suggested" && <span style={{ color: "#B54708", fontSize: 12, fontWeight: 600, marginRight: 6 }}>SUGGESTED</span>}
                {t.title}
              </div>
              <div style={{ fontSize: 12, color: "#5B606B" }}>
                {t.owner ?? "Unassigned"} · {t.priority} · {t.due_at ? new Date(t.due_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "no date"} ·{" "}
                {t.source_link ? <a href={t.source_link} target="_blank" rel="noreferrer">{t.source}</a> : t.source}
              </div>
            </div>
          ))}
        </section>

        <form action="/api/auth/logout" method="post">
          <button type="submit" style={{ ...button, background: "#FFFFFF", color: "#15171C", border: "1px solid #D6D7D1" }}>Sign out</button>
        </form>
      </div>
    </main>
  );
}

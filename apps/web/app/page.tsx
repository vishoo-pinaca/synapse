import { withWorkspace } from "@ftm/db";
import { getSession } from "../lib/session";
import { App } from "./ui/App";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session = await getSession();
  if (!session) {
    return (
      <main className="main narrow" style={{ paddingTop: "18vh", display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#2F4FD8", letterSpacing: "0.02em" }}>Synapse</div>
        <h1 style={{ fontSize: 32 }}>Every task, one list.</h1>
        <p style={{ margin: 0, color: "#3D414A", fontSize: 16, lineHeight: 1.5 }}>
          Tasks from Gmail, Slack and WhatsApp, plus everything you jot down, work and personal, in the order you want to do them.
        </p>
        <div><a className="btn primary" style={{ height: 48, padding: "0 20px" }} href="/api/auth/google/start">Sign in with Google</a></div>
      </main>
    );
  }
  const name = await withWorkspace(session.workspaceId, async (db) =>
    (await db.query(`SELECT COALESCE(p.name, u.name) AS name FROM users u LEFT JOIN people p ON p.is_me WHERE u.id = $1 LIMIT 1`, [session.userId])).rows[0]?.name as string | undefined);
  return <App firstName={(name ?? "there").split(" ")[0]} />;
}

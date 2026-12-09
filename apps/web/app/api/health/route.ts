import { pool } from "@ftm/db";

export const dynamic = "force-dynamic";

// For uptime monitors and the team: is the database up, and are the background
// services alive? Says nothing about anyone's data.
//   ok        the database answers (this is what Docker and monitors check)
//   worker    "ok" if the background worker checked in within 3 minutes
//   wa_bridge "ok" if the WhatsApp groups bridge checked in within 2 minutes, "off" if never started
export async function GET() {
  try {
    const { rows } = await pool().query(`SELECT service, extract(epoch FROM now() - at)::int AS age FROM heartbeats`);
    const age = (s: string) => rows.find((r) => r.service === s)?.age as number | undefined;
    const state = (a: number | undefined, limit: number) => (a === undefined ? "off" : a <= limit ? "ok" : `late (${a}s)`);
    return Response.json({ ok: true, database: "ok", worker: state(age("worker"), 180), wa_bridge: state(age("wa-bridge"), 120) });
  } catch {
    return Response.json({ ok: false, database: "down" }, { status: 503 });
  }
}

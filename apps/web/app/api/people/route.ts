import { normalisePhone } from "@ftm/integrations";
import { authed, bad, readJson } from "../../../lib/api";

const clean = (b: any) => ({
  name: typeof b.name === "string" ? b.name.trim().slice(0, 80) : undefined,
  email: typeof b.email === "string" ? (b.email.trim().toLowerCase() || null) : undefined,
  whatsapp_number: typeof b.whatsapp_number === "string" ? (b.whatsapp_number.trim() ? normalisePhone(b.whatsapp_number) : null) : undefined,
  muted: typeof b.muted === "boolean" ? b.muted : undefined,
  kind: b.kind === "personal" || b.kind === "team" ? b.kind : undefined,
});

// Add someone you work with (or family, for personal tasks).
export async function POST(req: Request) {
  const p = clean(await readJson(req));
  if (!p.name) return bad("Name is required");
  if (p.email && !/^[^\s@]+@[^\s@]+$/.test(p.email)) return bad("That email does not look right");
  return authed(async (db, s) => {
    const { rows } = await db.query(
      `INSERT INTO people (workspace_id, name, email, whatsapp_number, muted, kind, preferred_channel) VALUES ($1, $2, $3, $4, $5, $6, 'email') RETURNING id`,
      [s.workspaceId, p.name, p.email ?? null, p.whatsapp_number ?? null, p.muted ?? true, p.kind ?? "team"],
    );
    return Response.json({ id: rows[0].id });
  });
}

// Edit a person. You cannot edit or remove yourself here.
export async function PATCH(req: Request) {
  const b = await readJson(req);
  const p = clean(b);
  if (typeof b.id !== "string") return bad("id is required");
  if (p.email && !/^[^\s@]+@[^\s@]+$/.test(p.email)) return bad("That email does not look right");
  return authed(async (db) => {
    const sets: string[] = [];
    const vals: unknown[] = [b.id];
    for (const [k, v] of Object.entries(p)) if (v !== undefined && !(k === "name" && !v)) { vals.push(v); sets.push(`${k} = $${vals.length}`); }
    if (!sets.length) return bad("Nothing to change");
    const { rowCount } = await db.query(`UPDATE people SET ${sets.join(", ")} WHERE id = $1 AND NOT is_me`, vals);
    if (!rowCount) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ ok: true });
  });
}

import QRCode from "qrcode";
import { authed, bad, readJson } from "../../../../lib/api";

export const dynamic = "force-dynamic";

// State of the read-only WhatsApp link: pairing QR, linked number, groups to read.
export async function GET() {
  return authed(async (db, s) => {
    const b = (await db.query(`SELECT wanted, status, qr, phone, include_direct, error, updated_at FROM wa_bridge WHERE workspace_id = $1`, [s.workspaceId])).rows[0];
    const groups = (await db.query(`SELECT jid, subject, watched FROM wa_groups ORDER BY watched DESC, lower(subject) NULLS LAST`)).rows;
    const qr = b?.status === "waiting_for_scan" && b.qr ? await QRCode.toString(b.qr, { type: "svg", margin: 1, width: 240 }) : null;
    return Response.json({
      wanted: !!b?.wanted, status: b?.status ?? "off", phone: b?.phone ?? null, include_direct: !!b?.include_direct,
      error: b?.error ?? null, qr_svg: qr, groups,
    });
  });
}

// { action: "link" | "unlink" } | { include_direct: boolean } | { jid, watched }
export async function POST(req: Request) {
  const b = await readJson(req);
  return authed(async (db, s) => {
    const upsert = (col: string, v: unknown) =>
      db.query(
        `INSERT INTO wa_bridge (workspace_id, ${col}) VALUES ($1, $2) ON CONFLICT (workspace_id) DO UPDATE SET ${col} = EXCLUDED.${col}, updated_at = now()`,
        [s.workspaceId, v],
      );
    if (b.action === "link" || b.action === "unlink") await upsert("wanted", b.action === "link");
    else if (typeof b.include_direct === "boolean") await upsert("include_direct", b.include_direct);
    else if (typeof b.jid === "string" && typeof b.watched === "boolean") {
      const { rowCount } = await db.query(`UPDATE wa_groups SET watched = $2, updated_at = now() WHERE jid = $1`, [b.jid, b.watched]);
      if (!rowCount) return Response.json({ error: "Unknown group" }, { status: 404 });
    } else return bad("Nothing to change");
    return Response.json({ ok: true });
  });
}

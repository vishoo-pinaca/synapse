import { reorderToday } from "@ftm/integrations";
import { authed, bad, readJson } from "../../../../lib/api";

// The user dragged a task in today's list: save the order and learn from it.
export async function POST(req: Request) {
  const { order, moved } = await readJson(req);
  if (!Array.isArray(order) || typeof moved !== "string") return bad("order and moved are required");
  return authed(async (db, s) => {
    await reorderToday(db, s.workspaceId, order, moved);
    return Response.json({ ok: true });
  });
}

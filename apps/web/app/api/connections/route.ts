import { removeConnection } from "@ftm/integrations";
import { bad, readJson } from "../../../lib/api";
import { getSession } from "../../../lib/session";

// Disconnect one tool. Tasks already made from it stay.
export async function DELETE(req: Request) {
  const s = await getSession();
  if (!s) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { provider, account_ref } = await readJson(req);
  if (!["google", "slack", "whatsapp"].includes(provider) || typeof account_ref !== "string") return bad("provider and account_ref are required");
  if (!(await removeConnection(s.workspaceId, provider, account_ref))) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true });
}

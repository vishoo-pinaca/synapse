import { ConnectionTakenError, saveConnection } from "@ftm/integrations";
import { getSession } from "../../../../lib/session";
import { bad, readJson } from "../../../../lib/api";

// Saves the WhatsApp Business number's id and access token (from Meta's setup screens).
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return Response.json({ error: "Sign in first" }, { status: 401 });
  const { phone_number_id, access_token } = await readJson(req);
  if (!/^\d{6,}$/.test(String(phone_number_id ?? "")) || typeof access_token !== "string" || access_token.length < 20) {
    return bad("Enter the Phone number ID (digits) and the access token");
  }
  try {
    await saveConnection(s.workspaceId, "whatsapp", String(phone_number_id), { access_token, phone_number_id: String(phone_number_id) });
  } catch (err) {
    if (err instanceof ConnectionTakenError) return Response.json({ error: err.message }, { status: 409 });
    throw err;
  }
  return Response.json({ ok: true });
}

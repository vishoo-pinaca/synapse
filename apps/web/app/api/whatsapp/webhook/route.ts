import { parseWhatsAppWebhook, verifyWhatsAppSignature, whatsappQueue, workspaceFor } from "@ftm/integrations";

// Meta calls this once to confirm the URL when you set up the webhook.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  if (q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === process.env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(q.get("hub.challenge") ?? "");
  }
  return new Response("forbidden", { status: 403 });
}

// Incoming messages: verify, queue, answer fast.
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWhatsAppSignature(raw, req.headers.get("x-hub-signature-256"))) return new Response("bad signature", { status: 401 });
  for (const message of parseWhatsAppWebhook(JSON.parse(raw))) {
    const workspaceId = await workspaceFor("whatsapp", message.phoneNumberId);
    if (workspaceId) await whatsappQueue().add("message", { workspaceId, message }, { jobId: message.messageId });
  }
  return new Response("ok");
}

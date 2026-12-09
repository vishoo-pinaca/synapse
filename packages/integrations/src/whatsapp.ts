// WhatsApp Cloud API: webhook verification, inbound parsing, sending text.
import { ReconnectNeeded, UserError } from "./errors.js";
import { createHmac } from "node:crypto";
import { required } from "@ftm/db";
import { safeEqual } from "./crypto.js";

const GRAPH = () => `${process.env.WHATSAPP_GRAPH_URL ?? "https://graph.facebook.com"}/${process.env.WHATSAPP_GRAPH_VERSION ?? "v26.0"}`;

export interface WhatsAppCredentials {
  access_token: string; // permanent System User token
  phone_number_id: string;
}

/** Meta signs each webhook body with the app secret: header `X-Hub-Signature-256: sha256=<hex>`. */
export function verifyWhatsAppSignature(rawBody: string, header: string | null): boolean {
  if (!header) return false;
  const expected = "sha256=" + createHmac("sha256", required("WHATSAPP_APP_SECRET")).update(rawBody).digest("hex");
  return safeEqual(expected, header);
}

export interface WhatsAppInbound {
  phoneNumberId: string;
  messageId: string;
  from: string; // sender's number, digits only
  fromName: string | null;
  text: string | null; // null for media we do not read yet
  type: string;
  timestamp: Date;
  contextMessageId: string | null;
  forwarded: boolean;
}

/** Flattens a webhook payload into the messages it carries (status updates are ignored). */
export function parseWhatsAppWebhook(body: any): WhatsAppInbound[] {
  const out: WhatsAppInbound[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      if (!v?.messages) continue;
      const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages) {
        const text =
          m.type === "text" ? m.text?.body :
          m.type === "button" ? m.button?.text :
          m.type === "interactive" ? (m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title) :
          m.type === "image" || m.type === "document" || m.type === "video" ? (m.image?.caption ?? m.document?.caption ?? m.video?.caption ?? null) :
          null;
        out.push({
          phoneNumberId: v.metadata?.phone_number_id,
          messageId: m.id,
          from: m.from,
          fromName: names.get(m.from) ?? null,
          text: text ?? null,
          type: m.type,
          timestamp: new Date(Number(m.timestamp) * 1000),
          contextMessageId: m.context?.id ?? null,
          forwarded: Boolean(m.context?.forwarded || m.context?.frequently_forwarded),
        });
      }
    }
  }
  return out;
}

export async function sendWhatsAppText(creds: WhatsAppCredentials, to: string, body: string, replyTo?: string | null): Promise<string> {
  const res = await fetch(`${GRAPH()}/${creds.phone_number_id}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${creds.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body },
      ...(replyTo ? { context: { message_id: replyTo } } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message: string; code: number } };
  if (!res.ok || !data.messages?.[0]) {
    // 190: the access token expired or was revoked.
    if (res.status === 401 || data.error?.code === 190) throw new ReconnectNeeded("whatsapp", "The WhatsApp bot's access token stopped working. Disconnect the bot in Apps and connect it with a new permanent token.");
    // 131047: more than 24 hours since the person last wrote; only templates may be sent.
    if (data.error?.code === 131047) throw new UserError("It is over 24 hours since they last wrote, so WhatsApp only allows template messages now. Reply in WhatsApp yourself.");
    throw new Error(`WhatsApp send failed: ${data.error?.message ?? res.status}`);
  }
  return data.messages[0].id;
}

/** Normalises a typed phone number to WhatsApp's digits-only form, assuming India when no country code. */
export function normalisePhone(raw: string, defaultCountry = "91"): string {
  const digits = raw.replace(/\D/g, "");
  if (raw.trim().startsWith("+")) return digits;
  if (digits.length === 10) return defaultCountry + digits;
  return digits.replace(/^0+/, "");
}

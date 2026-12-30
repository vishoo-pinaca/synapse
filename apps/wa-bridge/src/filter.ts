// Pure decisions about which WhatsApp messages the bridge reads. Kept free of
// the WhatsApp library so it can be unit tested.

export interface MinimalMessage {
  key: { remoteJid?: string | null; id?: string | null; fromMe?: boolean | null; participant?: string | null; participantAlt?: string | null };
  message?: Record<string, any> | null;
  messageTimestamp?: number | { toNumber(): number } | null;
  pushName?: string | null;
}

export interface ReadRules {
  watchedGroups: Set<string>;
  includeDirect: boolean;
}

export type ChatKind = "group" | "direct" | "other";

export function chatKind(jid: string | null | undefined): ChatKind {
  if (!jid) return "other";
  if (jid.endsWith("@g.us")) return "group";
  if (jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid")) return "direct";
  return "other"; // status updates, broadcasts, channels
}

/** Only watched groups, and one-to-one chats when the user turned that on. Everything else is never stored. */
export function shouldRead(m: MinimalMessage, rules: ReadRules): boolean {
  const jid = m.key.remoteJid;
  const kind = chatKind(jid);
  if (kind === "group") return rules.watchedGroups.has(jid!);
  if (kind === "direct") return rules.includeDirect;
  return false;
}

/** Disappearing, view-once and edited messages wrap the real one. */
function unwrap(message: Record<string, any>): Record<string, any> {
  return message.ephemeralMessage?.message ?? message.viewOnceMessage?.message ?? message.viewOnceMessageV2?.message ?? message.editedMessage?.message ?? message;
}

/** The readable text of a message, or null for media without a caption, reactions, polls and the like. */
export function messageText(message: Record<string, any> | null | undefined): string | null {
  if (!message) return null;
  const m = unwrap(message);
  const text =
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    m.videoMessage?.caption ??
    m.documentMessage?.caption ??
    m.documentWithCaptionMessage?.message?.documentMessage?.caption ??
    null;
  const t = typeof text === "string" ? text.trim() : "";
  return t ? t : null;
}

/** The id of the message this one replies to (the quoted message), or null when it is not a reply. */
export function quotedId(message: Record<string, any> | null | undefined): string | null {
  if (!message) return null;
  const m = unwrap(message);
  const ctx =
    m.extendedTextMessage?.contextInfo ??
    m.imageMessage?.contextInfo ??
    m.videoMessage?.contextInfo ??
    m.documentMessage?.contextInfo ??
    m.documentWithCaptionMessage?.message?.documentMessage?.contextInfo ??
    null;
  const id = ctx?.stanzaId;
  return typeof id === "string" && id ? id : null;
}

export function timestampOf(m: MinimalMessage): Date {
  const ts = m.messageTimestamp;
  const n = typeof ts === "number" ? ts : ts && typeof ts === "object" ? ts.toNumber() : Math.floor(Date.now() / 1000);
  return new Date(n * 1000);
}

/** Digits of a phone-number JID, or null for privacy ids (@lid) that carry no number. */
export function phoneOf(jid: string | null | undefined): string | null {
  if (!jid || !jid.endsWith("@s.whatsapp.net")) return null;
  return jid.split("@")[0].split(":")[0];
}

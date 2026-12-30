// Stores the messages the user chose to share, and queues them for the task pipeline.
import { withWorkspace } from "@ftm/db";
import { inboundQueue, insertRawMessage } from "@ftm/integrations";
import { chatKind, messageText, phoneOf, quotedId, shouldRead, timestampOf, type MinimalMessage, type ReadRules } from "./filter.js";

export async function ingestMessages(
  ws: string,
  messages: MinimalMessage[],
  rules: ReadRules,
  subjects: Map<string, string>,
  lookupSubject: (jid: string) => Promise<string | null>,
): Promise<number> {
  let stored = 0;
  for (const m of messages) {
    try {
      if (!shouldRead(m, rules)) continue; // not chosen: never stored
      const text = messageText(m.message);
      if (!text || !m.key.id) continue;
      const jid = m.key.remoteJid!;
      const group = chatKind(jid) === "group";
      let subject = "WhatsApp chat";
      if (group) {
        subject = subjects.get(jid) ?? (await lookupSubject(jid)) ?? "WhatsApp group";
        subjects.set(jid, subject);
      }
      const senderJid = group ? (m.key.participant ?? null) : jid;
      // Privacy ids (@lid) carry no number; WhatsApp gives the phone JID alongside when it knows it.
      const senderPhone = m.key.fromMe ? null : (phoneOf(senderJid) ?? (group ? phoneOf(m.key.participantAlt) : null));
      const quoted = quotedId(m.message);
      const id = await withWorkspace(ws, async (db) => {
        const me = m.key.fromMe ? (await db.query(`SELECT name FROM people WHERE is_me`)).rows[0]?.name : null;
        return insertRawMessage(db, ws, {
          source: "whatsapp",
          externalId: `bridge:${jid}:${m.key.id}`,
          threadRef: jid,
          sender: m.key.fromMe ? "me" : (phoneOf(senderJid) ?? senderJid),
          senderName: m.key.fromMe ? (me ?? "Me") : (m.pushName ?? null),
          subject: group ? `WhatsApp group: ${subject}` : "WhatsApp chat",
          body: text,
          receivedAt: timestampOf(m),
          // via bridge: replies are written by the person in WhatsApp itself.
          replyMeta: {
            via: "bridge", chat: jid, group: group ? subject : null, message_id: m.key.id, from_me: !!m.key.fromMe, phone: phoneOf(jid),
            sender_phone: senderPhone,
            // A reply to an earlier message: the pipeline updates the task that message created.
            ...(quoted ? { quoted_external_id: `bridge:${jid}:${quoted}` } : {}),
          },
        });
      });
      if (id) {
        stored++;
        await inboundQueue().add("whatsapp-bridge", { workspaceId: ws, rawMessageId: id }, { jobId: id });
      }
    } catch (err) {
      console.error("could not store a WhatsApp message:", err instanceof Error ? err.message : err);
    }
  }
  return stored;
}

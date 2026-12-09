import { withWorkspace } from "@ftm/db";
import {
  allRoutes, getConnection, markReconnect, ReconnectNeeded, GoogleApiError, googleAccessToken, gmailCurrentHistoryId, gmailGetMessage,
  gmailNewMessageIds, hasGmail, gmailRecentIds, inboundQueue, insertRawMessage, updateConnectionConfig, type GoogleCredentials,
} from "@ftm/integrations";

/** Polls every connected Gmail inbox for new messages and queues them for the pipeline. */
export async function pollAllGmail(): Promise<void> {
  for (const route of await allRoutes("google")) {
    try {
      await pollGmail(route.workspaceId, route.key);
    } catch (err) {
      if (err instanceof ReconnectNeeded) {
        await markReconnect(route.workspaceId, "google", route.key).catch(() => {});
        console.warn(`gmail ${route.key}: access revoked, marked for reconnect`);
        continue;
      }
      console.error(`gmail poll failed for ${route.key}:`, err instanceof Error ? err.message : err);
    }
  }
}

async function pollGmail(workspaceId: string, account: string): Promise<void> {
  const conn = await withWorkspace(workspaceId, (db) => getConnection<GoogleCredentials>(db, "google", account));
  if (!conn || !hasGmail(conn.credentials.scope)) return;
  const token = await googleAccessToken(conn.credentials);

  let ids: string[];
  let historyId: string;
  const stored: string | undefined = conn.config.gmail_history_id;
  if (!stored) {
    // First run: take the last day of inbox, then follow history from here on.
    historyId = await gmailCurrentHistoryId(token);
    ids = await gmailRecentIds(token);
  } else {
    try {
      ({ ids, historyId } = await gmailNewMessageIds(token, stored));
    } catch (err) {
      // History ids expire after about a week offline: restart from now.
      if (err instanceof GoogleApiError && err.status === 404) {
        historyId = await gmailCurrentHistoryId(token);
        ids = [];
      } else throw err;
    }
  }

  for (const id of ids) {
    let msg;
    try {
      msg = await gmailGetMessage(token, id);
    } catch (err) {
      if (err instanceof GoogleApiError && err.status === 404) continue; // deleted since
      throw err;
    }
    if (msg.from?.toLowerCase() === account.toLowerCase()) continue; // own sent mail copied to inbox
    const rawId = await withWorkspace(workspaceId, (db) =>
      insertRawMessage(db, workspaceId, {
        source: "gmail",
        externalId: msg.id,
        threadRef: msg.threadId,
        sender: msg.from,
        senderName: msg.fromName,
        subject: msg.subject,
        body: msg.body || "(no text)",
        permalink: msg.permalink,
        receivedAt: msg.receivedAt,
        replyMeta: {
          account, thread_id: msg.threadId, message_id: msg.messageIdHeader, references: msg.references, subject: msg.subject,
          from: msg.fromHeader, reply_to: msg.replyToHeader, to_list: msg.toHeader, cc_list: msg.ccHeader,
        },
      }),
    );
    if (rawId) await inboundQueue().add("gmail", { workspaceId, rawMessageId: rawId }, { jobId: rawId });
  }
  await withWorkspace(workspaceId, (db) => updateConnectionConfig(db, conn.id, { gmail_history_id: historyId }));
}

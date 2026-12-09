import { withWorkspace } from "@ftm/db";
import {
  getConnection, inboundQueue, insertRawMessage, isIngestible, slackPermalink, slackUserName,
  type SlackCredentials, type SlackEventJob, type SlackMessageEvent,
} from "@ftm/integrations";

/** Turns one Slack event into a raw message and queues it for the pipeline. */
export async function handleSlackEvent(job: SlackEventJob): Promise<void> {
  const e = job.event as SlackMessageEvent;
  if (!isIngestible(e)) return;
  const conn = await withWorkspace(job.workspaceId, (db) => getConnection<SlackCredentials>(db, "slack", job.teamId));
  if (!conn) return;
  if (e.user === conn.credentials.bot_user_id) return;

  const token = conn.credentials.bot_token;
  const [permalink, senderName] = await Promise.all([
    slackPermalink(conn.credentials.user_token ?? token, e.channel, e.ts),
    slackUserName(token, e.user!),
  ]);
  const where = e.channel_type === "im" ? "Direct message" : e.channel_type === "mpim" ? "Group DM" : "Channel";
  const rawId = await withWorkspace(job.workspaceId, (db) =>
    insertRawMessage(db, job.workspaceId, {
      source: "slack",
      externalId: `${e.channel}:${e.ts}`,
      threadRef: e.thread_ts ? `${e.channel}:${e.thread_ts}` : null,
      sender: e.user,
      senderName,
      subject: where,
      body: e.text!,
      permalink,
      receivedAt: new Date(Number(e.ts) * 1000),
      replyMeta: { team_id: job.teamId, channel: e.channel, thread_ts: e.thread_ts ?? e.ts },
    }),
  );
  if (rawId) await inboundQueue().add("slack", { workspaceId: job.workspaceId, rawMessageId: rawId }, { jobId: rawId });
}

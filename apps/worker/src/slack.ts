import { withWorkspace } from "@ftm/db";
import {
  getConnection, inboundQueue, markReconnect, ReconnectNeeded, insertRawMessage, isIngestible, slackAccountRef, slackPermalink, slackPlaceFor, slackRelevant,
  slackUserName, type SlackCredentials, type SlackEventJob, type SlackMessageEvent,
} from "@ftm/integrations";

/**
 * One Slack event, for one person's private space. Everyone in a Slack team
 * receives the same events, so each space keeps only what its person can see
 * and what concerns them: their DMs and group DMs, and channel messages that
 * mention them or where they hand out work.
 */
export async function handleSlackEvent(job: SlackEventJob): Promise<void> {
  const e = job.event as SlackMessageEvent;
  if (!isIngestible(e)) return;
  const conn = await withWorkspace(job.workspaceId, async (db) => {
    const ref = (await db.query(`SELECT account_ref FROM connections WHERE provider = 'slack' AND config->>'team_id' = $1 AND status = 'active' LIMIT 1`, [job.teamId])).rows[0]?.account_ref;
    return ref ? getConnection<SlackCredentials>(db, "slack", ref) : null;
  });
  if (!conn || !conn.credentials.user_token) return;
  const c = conn.credentials;
  if (e.user === c.bot_user_id) return;

  let place;
  try {
    place = await slackPlaceFor(c.user_token!, c.authed_user_id, e.channel);
  } catch (err) {
    // Their Slack access was revoked: stop reading for them and ask them to reconnect.
    if (err instanceof ReconnectNeeded) return markReconnect(job.workspaceId, "slack", conn.accountRef);
    throw err;
  }
  if (!slackRelevant(e, c.authed_user_id, place)) return;

  const [permalink, senderName] = await Promise.all([slackPermalink(c.user_token!, e.channel, e.ts), slackUserName(c.bot_token, e.user!)]);
  const where = place!.kind === "dm" ? `Slack DM from ${senderName ?? "someone"}` : place!.kind === "group_dm" ? "Slack group DM" : `Slack #${place!.name ?? "channel"}`;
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
      replyMeta: {
        team_id: job.teamId,
        channel: e.channel,
        channel_name: place!.name,
        place: place!.kind,
        // In a channel, answer in the message's thread; in a DM, answer in the conversation (or its thread if it was one).
        thread_ts: e.thread_ts ?? (place!.kind === "channel" ? e.ts : null),
      },
    }),
  );
  if (rawId) await inboundQueue().add("slack", { workspaceId: job.workspaceId, rawMessageId: rawId }, { jobId: rawId });
}

export { slackAccountRef };

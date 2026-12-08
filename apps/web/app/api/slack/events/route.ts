import { slackEventQueue, verifySlackSignature, workspaceFor } from "@ftm/integrations";

// Slack expects an answer within 3 seconds: verify, queue, return.
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifySlackSignature(raw, req.headers.get("x-slack-request-timestamp"), req.headers.get("x-slack-signature"))) {
    return new Response("bad signature", { status: 401 });
  }
  const body = JSON.parse(raw);
  if (body.type === "url_verification") return Response.json({ challenge: body.challenge });
  if (body.type === "event_callback" && body.event) {
    const workspaceId = await workspaceFor("slack", body.team_id);
    if (workspaceId) {
      await slackEventQueue().add("event", { workspaceId, teamId: body.team_id, event: body.event }, { jobId: body.event_id });
    }
  }
  return new Response("ok");
}

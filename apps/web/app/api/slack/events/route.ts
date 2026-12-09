import { slackEventQueue, verifySlackSignature, workspacesFor } from "@ftm/integrations";

// Slack expects an answer within 3 seconds: verify, queue, return.
// Each person who connected this Slack team gets their own copy of the event;
// the worker then keeps it only if it concerns them and they can see it.
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifySlackSignature(raw, req.headers.get("x-slack-request-timestamp"), req.headers.get("x-slack-signature"))) {
    return new Response("bad signature", { status: 401 });
  }
  const body = JSON.parse(raw);
  if (body.type === "url_verification") return Response.json({ challenge: body.challenge });
  if (body.type === "event_callback" && body.event) {
    for (const workspaceId of await workspacesFor("slack", body.team_id)) {
      await slackEventQueue().add("event", { workspaceId, teamId: body.team_id, event: body.event }, { jobId: `${body.event_id}-${workspaceId}` });
    }
  }
  return new Response("ok");
}

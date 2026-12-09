import { inboundQueue, insertRawMessage } from "@ftm/integrations";
import { authed, bad } from "../../../lib/api";

// Quick capture: typed (or transcribed) text becomes tasks through the pipeline.
export async function POST(req: Request) {
  const { text } = await req.json();
  if (typeof text !== "string" || !text.trim()) return bad("Type something first");
  return authed(async (db, s) => {
    const id = await insertRawMessage(db, s.workspaceId, {
      source: "capture",
      externalId: `capture:${Date.now()}:${Math.random().toString(36).slice(2)}`,
      subject: "Quick capture",
      body: text.trim(),
      receivedAt: new Date(),
    });
    // Queue after this transaction commits, so the worker can see the row.
    queueMicrotask(() => void inboundQueue().add("capture", { workspaceId: s.workspaceId, rawMessageId: id! }, { jobId: id!, delay: 500 }));
    return Response.json({ ok: true });
  });
}

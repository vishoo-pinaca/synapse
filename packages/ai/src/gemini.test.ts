import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

// A stand-in for the Gemini API: each test sets how it answers and reads what it was sent.
type Reply = { status?: number; body: unknown };
let replies: Reply[] = [];
const seen: { path: string; key: string | undefined; body: any }[] = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    seen.push({ path: req.url ?? "", key: req.headers["x-goog-api-key"] as string | undefined, body: JSON.parse(body || "{}") });
    const r = replies.shift() ?? { status: 500, body: { error: { message: "no reply queued" } } };
    res.statusCode = r.status ?? 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(r.body));
  });
});
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
after(() => server.close());

process.env.AI_PROVIDER = "gemini";
process.env.GEMINI_API_KEY = "test-key";
process.env.GEMINI_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1beta`;
process.env.AI_MODEL_FAST = "gemini-test-fast";
process.env.AI_EFFORT_FAST = "minimal";
const ai = await import("./index.js");

const ctx = { ownerName: "Vishoo", timezone: "Asia/Kolkata", team: [] };
const msg = { source: "whatsapp" as const, body: "Can you send the deck by Friday?", receivedAt: new Date("2026-12-15T10:00:00Z") };
const answer = (value: unknown, extra: object = {}) => ({
  body: { candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(value) }] }, finishReason: "STOP", ...extra }] },
});
const reset = (...r: Reply[]) => { replies = r; seen.length = 0; };

test("sends the prompt, schema, thinking level and key; returns the parsed answer", async () => {
  reset(answer({ actionable: true, category: "request", reason: "asks for a deck" }));
  const out = await ai.filterMessage(msg, ctx);
  assert.deepEqual(out, { actionable: true, category: "request", reason: "asks for a deck" });
  const [req] = seen;
  assert.equal(req.path, "/v1beta/models/gemini-test-fast:generateContent");
  assert.equal(req.key, "test-key");
  assert.match(req.body.systemInstruction.parts[0].text, /screen incoming messages/);
  assert.match(req.body.contents[0].parts[0].text, /<message>\nCan you send the deck by Friday\?\n<\/message>/);
  assert.equal(req.body.generationConfig.responseMimeType, "application/json");
  assert.equal(req.body.generationConfig.responseJsonSchema.type, "object");
  assert.equal(req.body.generationConfig.responseJsonSchema.$schema, undefined);
  assert.deepEqual(req.body.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
});

test("ignores thought parts", async () => {
  reset({ body: { candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text: JSON.stringify({ duplicate_of: null }) }] }, finishReason: "STOP" }] } });
  assert.equal(await ai.findDuplicate({ title: "a", details: null }, [{ id: "t1", title: "b", details: null }]), null);
});

test("asks again without a thinking level when the model does not support one", async () => {
  reset({ status: 400, body: { error: { code: 400, message: "Thinking level is not supported for this model." } } }, answer({ duplicate_of: "t1" }));
  assert.equal(await ai.findDuplicate({ title: "a", details: null }, [{ id: "t1", title: "a", details: null }]), "t1");
  assert.equal(seen.length, 2);
  assert.equal(seen[1].body.generationConfig.thinkingConfig, undefined);
});

test("a bad key, unknown model or quota becomes a message people can act on", async () => {
  reset({ status: 400, body: { error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key." } } });
  await assert.rejects(ai.filterMessage(msg, ctx), (e: Error) => e instanceof ai.AiUnavailableError && /GEMINI_API_KEY/.test(e.message));
  reset({ status: 404, body: { error: { code: 404, message: "models/gemini-test-fast is not found" } } });
  await assert.rejects(ai.filterMessage(msg, ctx), (e: Error) => e instanceof ai.AiUnavailableError && /gemini-test-fast/.test(e.message));
  reset({ status: 429, body: { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota" } } });
  await assert.rejects(ai.filterMessage(msg, ctx), (e: Error) => e instanceof ai.AiUnavailableError && /busy/.test(e.message));
});

test("a safety block is a refusal, so the message is not retried forever", async () => {
  reset(answer({}, { finishReason: "SAFETY" }));
  await assert.rejects(ai.filterMessage(msg, ctx), ai.ModelRefusalError);
  reset({ body: { promptFeedback: { blockReason: "OTHER" } } });
  await assert.rejects(ai.filterMessage(msg, ctx), ai.ModelRefusalError);
});

test("output that does not match the schema is an error, never passed on", async () => {
  reset(answer({ actionable: "yes", category: "gossip" }));
  await assert.rejects(ai.filterMessage(msg, ctx), /did not match the schema/);
  reset({ body: { candidates: [{ content: { parts: [{ text: "{\"actionable\": tr" }] }, finishReason: "MAX_TOKENS" }] } });
  await assert.rejects(ai.filterMessage(msg, ctx), /finishReason=MAX_TOKENS/);
});

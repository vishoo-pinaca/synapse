import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

process.env.ENCRYPTION_KEY = "11".repeat(32);
process.env.SESSION_SECRET = "test-secret";
process.env.SLACK_SIGNING_SECRET = "slack-secret";

const { encryptJson, decryptJson, sign, verify } = await import("./crypto.js");
const { verifySlackSignature, isIngestible } = await import("./slack.js");
const { extractText, htmlToText, stripQuoted } = await import("./google.js");

test("credentials round-trip through encryption and tampering is rejected", () => {
  const blob = encryptJson({ refresh_token: "abc" });
  assert.deepEqual(decryptJson(blob), { refresh_token: "abc" });
  blob[blob.length - 1] ^= 1;
  assert.throws(() => decryptJson(blob));
});

test("signed tokens verify, and expired or altered ones do not", () => {
  const t = sign({ userId: "u1" }, 60);
  assert.equal(verify<{ userId: string }>(t)?.userId, "u1");
  assert.equal(verify(t.slice(0, -2) + "xx"), null);
  assert.equal(verify(sign({ a: 1 }, -1)), null);
  assert.equal(verify(undefined), null);
});

test("Slack signature check accepts Slack's format and rejects replays", () => {
  const body = '{"type":"event_callback"}';
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", "slack-secret").update(`v0:${ts}:${body}`).digest("hex");
  assert.equal(verifySlackSignature(body, ts, sig), true);
  assert.equal(verifySlackSignature(body + " ", ts, sig), false);
  assert.equal(verifySlackSignature(body, String(Number(ts) - 600), sig), false);
});

test("only human Slack messages are ingested", () => {
  const base = { type: "message", channel: "C1", ts: "1.2", user: "U1", text: "please send the deck" };
  assert.equal(isIngestible(base), true);
  assert.equal(isIngestible({ ...base, bot_id: "B1" }), false);
  assert.equal(isIngestible({ ...base, subtype: "message_changed" }), false);
  assert.equal(isIngestible({ ...base, text: "  " }), false);
});

test("email text: plain preferred, html stripped, quoted history dropped", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const msg = {
    mimeType: "multipart/alternative",
    parts: [
      { mimeType: "text/html", body: { data: b64("<p>Hi</p>") } },
      { mimeType: "text/plain", body: { data: b64("Can you send the deck by Friday?\n\nOn Mon, Priya wrote:\n> old stuff") } },
    ],
  };
  assert.equal(extractText(msg), "Can you send the deck by Friday?");
  assert.equal(htmlToText("<p>Hello&nbsp;<b>there</b></p><style>x{}</style>"), "Hello there");
  assert.equal(stripQuoted("a\n> b\nc"), "a\nc");
});

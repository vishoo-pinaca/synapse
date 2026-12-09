import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

process.env.WHATSAPP_APP_SECRET = "wa-secret";
const { features, score, learn, preferencesFromMove, DEFAULT_WEIGHTS, localDate } = await import("./priority.js");
const { parseWhatsAppWebhook, verifyWhatsAppSignature, normalisePhone } = await import("./whatsapp.js");
const { buildEmail, replySubject } = await import("./reply.js");

const now = new Date("2026-12-09T06:00:00Z"); // 11:30 IST
const task = (o: Partial<any>) => ({ id: "t", due_at: null, priority: "medium", area: "work", source: "gmail", status: "todo", owner_is_me: true, created_at: now, ...o });

test("local dates follow the workspace time zone", () => {
  assert.equal(localDate(new Date("2026-12-09T20:00:00Z"), "Asia/Kolkata"), "2026-12-10");
});

test("features describe due date, priority and area", () => {
  const x = features(task({ due_at: new Date("2026-12-08T10:00:00Z"), priority: "high", area: "personal" }), now, "Asia/Kolkata");
  assert.equal(x.overdue, 1);
  assert.equal(x.p_high, 1);
  assert.equal(x.personal, 1);
  assert.equal(features(task({ due_at: new Date("2026-12-09T12:30:00Z") }), now, "Asia/Kolkata").due_today, 1);
});

test("default ranking puts overdue urgent work above a low task with no date", () => {
  const a = features(task({ due_at: new Date("2026-12-08T10:00:00Z"), priority: "urgent" }), now, "Asia/Kolkata");
  const b = features(task({ priority: "low" }), now, "Asia/Kolkata");
  assert.ok(score(DEFAULT_WEIGHTS, a) > score(DEFAULT_WEIGHTS, b));
});

test("the model learns that personal tasks come first after repeated reorders", () => {
  const personal = features(task({ area: "personal", priority: "low" }), now, "Asia/Kolkata");
  const work = features(task({ priority: "high" }), now, "Asia/Kolkata");
  let w = { ...DEFAULT_WEIGHTS };
  assert.ok(score(w, work) > score(w, personal));
  for (let i = 0; i < 40; i++) w = learn(w, personal, work);
  assert.ok(score(w, personal) > score(w, work), "personal now ranks above work");
});

test("a drag produces the right preferences", () => {
  assert.deepEqual(preferencesFromMove(["a", "b", "c", "d"], ["c", "a", "b", "d"], "c"), [["c", "a"], ["c", "b"]]);
  assert.deepEqual(preferencesFromMove(["a", "b", "c"], ["b", "c", "a"], "a"), [["b", "a"], ["c", "a"]]);
  assert.deepEqual(preferencesFromMove(["a", "b"], ["a", "b"], "a"), []);
});

test("WhatsApp webhooks are verified and parsed", () => {
  const body = JSON.stringify({ entry: [{ changes: [{ value: {
    metadata: { phone_number_id: "PN1" },
    contacts: [{ wa_id: "919800000000", profile: { name: "Mom" } }],
    messages: [{ id: "wamid.1", from: "919800000000", timestamp: "1765260000", type: "text", text: { body: "Call me tonight" } }],
  } }] }] });
  const sig = "sha256=" + createHmac("sha256", "wa-secret").update(body).digest("hex");
  assert.equal(verifyWhatsAppSignature(body, sig), true);
  assert.equal(verifyWhatsAppSignature(body + " ", sig), false);
  const [m] = parseWhatsAppWebhook(JSON.parse(body));
  assert.equal(m.text, "Call me tonight");
  assert.equal(m.fromName, "Mom");
  assert.equal(m.phoneNumberId, "PN1");
  assert.deepEqual(parseWhatsAppWebhook({ entry: [{ changes: [{ value: { statuses: [{}] } }] }] }), []);
});

test("phone numbers normalise to WhatsApp form", () => {
  assert.equal(normalisePhone("98918 95050"), "919891895050");
  assert.equal(normalisePhone("+91 98918-95050"), "919891895050");
});

test("email replies thread correctly", () => {
  assert.equal(replySubject("Q3 numbers"), "Re: Q3 numbers");
  assert.equal(replySubject("RE: Q3 numbers"), "RE: Q3 numbers");
  const raw = Buffer.from(buildEmail({ from: "a@x.org", to: "b@y.com", subject: "Re: Plan", inReplyTo: "<m1@y.com>", references: "<m0@y.com> <m1@y.com>", body: "Sounds good" }), "base64url").toString();
  assert.match(raw, /In-Reply-To: <m1@y.com>/);
  assert.match(raw, /References: <m0@y.com> <m1@y.com>/);
  assert.ok(raw.includes(Buffer.from("Sounds good").toString("base64")));
});

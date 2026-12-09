// End-to-end check: signed Slack webhook -> queue -> worker -> Claude (fake) -> tasks.
// Needs: web on $BASE_URL, worker running, fake Claude, a migrated + seeded database.
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { saveConnection, sign } from "@ftm/integrations";

const BASE = process.env.BASE_URL ?? "http://localhost:3077";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
await owner.connect();
const ws = (await owner.query("SELECT id FROM workspaces WHERE name = 'Pinaca'")).rows[0].id;
await saveConnection(ws, "slack", "T123", { bot_token: "xoxb-fake", bot_user_id: "UBOT", user_token: null, authed_user_id: "UME" }, { team_name: "Pinaca" });

for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(1000); }
assert.equal((await fetch(`${BASE}/api/health`)).status, 200, "health");

const post = async (obj, secret = process.env.SLACK_SIGNING_SECRET) => {
  const body = JSON.stringify(obj); const ts = String(Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex");
  return fetch(`${BASE}/api/slack/events`, { method: "POST", body, headers: { "x-slack-request-timestamp": ts, "x-slack-signature": sig, "content-type": "application/json" } });
};
assert.deepEqual(await (await post({ type: "url_verification", challenge: "abc" })).json(), { challenge: "abc" });
assert.equal((await post({ type: "event_callback" }, "wrong")).status, 401, "bad signature rejected");
const ev = { type: "event_callback", team_id: "T123", event_id: "Ev1", event: { type: "message", channel: "D1", channel_type: "im", user: "U9", ts: "1765200000.000100", text: "Can you send the investor deck to Priya by Thursday? Also Rohit should rework the onboarding emails." } };
assert.equal((await post(ev)).status, 200);
assert.equal((await post(ev)).status, 200, "retry accepted");

let raws = [];
for (let i = 0; i < 60; i++) {
  raws = (await owner.query("SELECT status FROM raw_messages")).rows;
  if (raws.length && raws.every((r) => r.status !== "pending")) break;
  await sleep(500);
}
assert.equal(raws.length, 1, "retry stored once");
assert.equal(raws[0].status, "processed");
const tasks = (await owner.query("SELECT t.title, t.status, p.name AS owner FROM tasks t LEFT JOIN people p ON p.id = t.owner_id ORDER BY t.title")).rows;
assert.deepEqual(tasks.map((t) => [t.title, t.status, t.owner]), [
  ["Rework onboarding emails", "suggested", "Rohit"],
  ["Send investor deck to Priya", "todo", "Ujjawal Jain"],
]);
const leak = (await owner.query("SELECT position(convert_to('xoxb-fake','UTF8') in credentials_enc) AS p FROM connections")).rows[0].p;
assert.equal(leak, 0, "tokens encrypted at rest");
console.log("ok: slack intake, dedupe, never auto-assign, encryption");

// ---- The app's API, signed in as the founder ----
const me = (await owner.query("SELECT u.id FROM users u WHERE u.email = 'ujjawal.jain@pinaca.org'")).rows[0].id;
const cookie = `ftm_session=${sign({ userId: me, workspaceId: ws }, 3600)}`;
const api = async (path, body, method = body ? "POST" : "GET") => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
};
const FAKE = process.env.FAKE_URL ?? "http://localhost:4011";
const sent = async () => (await fetch(`${FAKE}/_sent`)).json();
const waitFor = async (what, fn) => {
  for (let i = 0; i < 60; i++) { const v = await fn(); if (v) return v; await sleep(500); }
  throw new Error(`timed out waiting for ${what}`);
};
const taskByTitle = (title) => owner.query("SELECT * FROM tasks WHERE title = $1", [title]).then((r) => r.rows[0]);

assert.equal((await fetch(`${BASE}/api/tasks/list`)).status, 401, "list needs sign-in");
let list = await api("/api/tasks/list");
assert.equal(list.tasks.length, 2);
assert.ok(list.people.find((p) => p.name === "Rohit").muted, "Rohit is muted");
const deck = list.tasks.find((t) => t.title === "Send investor deck to Priya");
assert.equal(deck.can_reply, true, "slack task can be replied to");
assert.ok(list.todayIds.includes(deck.id), "high-priority task is on today's list");
const rohitTask = list.tasks.find((t) => t.owner_name === "Rohit");
assert.ok(!list.todayIds.includes(rohitTask.id), "other people's tasks stay off my today list");

// Quick capture of a personal task.
await api("/api/tasks", { text: "Call Mom tonight" });
const mom = await waitFor("capture", () => taskByTitle("Call Mom"));
assert.equal(mom.area, "personal");
assert.equal(mom.status, "todo");
console.log("ok: quick capture of a personal task");

// ---- WhatsApp ----
await saveConnection(ws, "whatsapp", "1234567890", { access_token: "EAAG-fake-token-for-tests-123", phone_number_id: "1234567890" });
const wa = await fetch(`${BASE}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${process.env.WHATSAPP_VERIFY_TOKEN}&hub.challenge=42`);
assert.equal(await wa.text(), "42", "webhook verification");
assert.equal((await fetch(`${BASE}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`)).status, 403);
const waPost = (from, name, id, text, secret = process.env.WHATSAPP_APP_SECRET) => {
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "WABA", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { display_phone_number: "15550001111", phone_number_id: "1234567890" },
    contacts: [{ wa_id: from, profile: { name } }],
    messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] } }] }] });
  const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  return fetch(`${BASE}/api/whatsapp/webhook`, { method: "POST", body, headers: { "x-hub-signature-256": sig, "content-type": "application/json" } });
};
assert.equal((await waPost("919891895050", "Ujjawal", "wamid.bad", "hi", "wrong")).status, 401, "bad WhatsApp signature rejected");
assert.equal((await waPost("919891895050", "Ujjawal", "wamid.1", "Plan dinner with wife on Saturday")).status, 200);
const dinner = await waitFor("whatsapp note to self", () => taskByTitle("Book dinner with wife"));
assert.equal(dinner.area, "personal");
const confirm = await waitFor("confirmation", async () => (await sent()).find((m) => m.channel === "whatsapp" && m.reply_to === "wamid.1"));
assert.equal(confirm.to, "919891895050");
assert.match(confirm.text, /Added:\n• Book dinner with wife/);
assert.equal(confirm.auth, "Bearer EAAG-fake-token-for-tests-123");

assert.equal((await waPost("919891895050", "Ujjawal", "wamid.2", "What's pending with Rohit?")).status, 200);
const answer = await waitFor("answer", async () => (await sent()).find((m) => m.reply_to === "wamid.2"));
assert.match(answer.text, /Rohit has one open task\.\n• Rework onboarding emails/);

assert.equal((await waPost("919812345678", "Vendor", "wamid.3", "Please review the vendor contract")).status, 200);
const contract = await waitFor("message from someone else", () => taskByTitle("Review vendor contract"));
assert.equal(contract.source, "whatsapp");
await sleep(1000);
assert.ok(!(await sent()).some((m) => m.to === "919812345678"), "nothing sent back to other people automatically");
console.log("ok: whatsapp verify, note to self, question, message from someone else");

// ---- Today's priority list: drag and learn ----
list = await api("/api/tasks/list");
const before = list.todayIds;
assert.ok(before.includes(mom.id) && before.includes(deck.id));
const last = before[before.length - 1];
const newOrder = [last, ...before.filter((id) => id !== last), dinner.id]; // also drag dinner onto today
await api("/api/today/reorder", { order: newOrder, moved: last });
list = await api("/api/tasks/list");
assert.deepEqual(list.todayIds, newOrder, "today keeps my order");
assert.equal(list.workspace.learnedFrom, 1, "learned from one move");
const model = (await owner.query("SELECT priority_model FROM workspaces WHERE id = $1", [ws])).rows[0].priority_model;
assert.ok(Object.keys(model.weights).length > 0, "weights saved");
await api("/api/today/reorder", { order: newOrder.filter((id) => id !== dinner.id), moved: newOrder[0] });
list = await api("/api/tasks/list");
assert.ok(!list.todayIds.includes(dinner.id), "dragged off today stays off");
console.log("ok: today list reorder, learning, add and remove");

// ---- Board ----
await api("/api/board/move", { id: mom.id, status: "in_progress", order: [mom.id] });
await api("/api/board/move", { id: rohitTask.id, status: "todo", order: [rohitTask.id, deck.id] });
assert.equal((await taskByTitle("Call Mom")).status, "in_progress");
assert.equal((await taskByTitle("Rework onboarding emails")).board_rank, 1);
await api("/api/board/move", { id: mom.id, status: "done", order: [mom.id] });
assert.ok((await taskByTitle("Call Mom")).completed_at, "done sets completed time");
const bad = await fetch(`${BASE}/api/board/move`, { method: "POST", headers: { cookie }, body: JSON.stringify({ id: mom.id, status: "nope", order: [] }) });
assert.equal(bad.status, 400);
await api(`/api/tasks/${deck.id}`, { priority: "urgent", area: "work" }, "PATCH");
assert.equal((await taskByTitle("Send investor deck to Priya")).priority, "urgent");
console.log("ok: board moves and edits");

// ---- Replies on the original channel ----
const { draft } = await api(`/api/tasks/${deck.id}/draft`, { instruction: "say Thursday" });
assert.match(draft, /Thursday/);
assert.deepEqual(await api(`/api/tasks/${deck.id}/reply`, { text: draft }), { ok: true, channel: "slack" });
const slackReply = (await sent()).find((m) => m.channel === "slack");
assert.deepEqual([slackReply.to, slackReply.thread_ts, slackReply.auth], ["D1", "1765200000.000100", "Bearer xoxb-fake"]);
assert.deepEqual(await api(`/api/tasks/${contract.id}/reply`, { text: "Will review today." }), { ok: true, channel: "whatsapp" });
const waReply = (await sent()).find((m) => m.to === "919812345678");
assert.deepEqual([waReply.text, waReply.reply_to], ["Will review today.", "wamid.3"]);
const noSource = await fetch(`${BASE}/api/tasks/${mom.id}/reply`, { method: "POST", headers: { cookie }, body: JSON.stringify({ text: "x" }) });
assert.equal(noSource.status, 400, "captured tasks have nothing to reply to");
console.log("ok: draft and reply on slack and whatsapp");

// ---- Ask ----
const ask = await api("/api/ask", { question: "What's pending with Rohit?" });
assert.equal(ask.answer, "Rohit has one open task.");
assert.deepEqual(ask.task_ids, [rohitTask.id]);

// ---- Nobody muted was ever contacted ----
const muted = (await owner.query("SELECT whatsapp_number, email FROM people WHERE muted")).rows.flatMap((p) => [p.whatsapp_number, p.email]).filter(Boolean);
assert.ok(!(await sent()).some((m) => muted.includes(m.to)), "muted people got nothing");
await owner.end();
console.log("e2e: all checks passed");

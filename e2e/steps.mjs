// End-to-end checks against the running app, worker and fake outside services:
// intake from Slack, WhatsApp and capture; today list, board, replies; and
// privacy between people (two founders in one Slack team, plus an assignee).
// Needs: web on $BASE_URL, worker running, e2e/fake-claude.mjs, a migrated + seeded database.
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { saveConnection, sign } from "@ftm/integrations";

const BASE = process.env.BASE_URL ?? "http://localhost:3077";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
await owner.connect();
const ws = (await owner.query("SELECT id FROM workspaces WHERE name = 'Pinaca'")).rows[0].id;
await saveConnection(ws, "slack", "T123:UME", { bot_token: "xoxb-fake", bot_user_id: "UBOT", user_token: "xoxp-fake-me", authed_user_id: "UME" }, { team_name: "Pinaca", team_id: "T123" }, "T123");

// A second founder in the same company and Slack team, with their own private space.
const userB = (await owner.query(`INSERT INTO users (email, name) VALUES ('cofounder@pinaca.org', 'Co Founder') RETURNING id`)).rows[0].id;
const wsB = (await owner.query(`INSERT INTO workspaces (name) VALUES ('Co Founder') RETURNING id`)).rows[0].id;
await owner.query(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [wsB, userB]);
await owner.query(`INSERT INTO people (workspace_id, name, email, is_me, preferred_channel) VALUES ($1, 'Co Founder', 'cofounder@pinaca.org', true, 'email')`, [wsB]);
await saveConnection(wsB, "slack", "T123:UB", { bot_token: "xoxb-fake", bot_user_id: "UBOT", user_token: "xoxp-fake-b", authed_user_id: "UB" }, { team_name: "Pinaca", team_id: "T123" }, "T123");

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
for (const r of (await owner.query("SELECT position(convert_to('xoxp-fake','UTF8') in credentials_enc) AS p FROM connections")).rows) assert.equal(r.p, 0, "tokens encrypted at rest");
assert.equal((await owner.query("SELECT count(*)::int AS n FROM raw_messages WHERE workspace_id = $1", [wsB])).rows[0].n, 0, "the other founder did not get my DM");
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
// A DM is answered in the same DM, as me (my own Slack account, not the bot).
assert.deepEqual([slackReply.to, slackReply.thread_ts, slackReply.auth], ["D1", null, "Bearer xoxp-fake-me"]);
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

// ==== Privacy: two founders in the same Slack team ====
const cookieB = `ftm_session=${sign({ userId: userB, workspaceId: wsB }, 3600)}`;
const apiAs = async (c, path, body, method = body ? "POST" : "GET") => {
  const res = await fetch(`${BASE}${path}`, { method, headers: { cookie: c, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const rawCount = async (w) => (await owner.query("SELECT count(*)::int AS n FROM raw_messages WHERE workspace_id = $1", [w])).rows[0].n;
const aBefore = await rawCount(ws);
// In #marketing (both are members), mentioning only the co-founder.
assert.equal((await post({ type: "event_callback", team_id: "T123", event_id: "Ev2", event: { type: "message", channel: "C1", channel_type: "channel", user: "U9", ts: "1765200100.000100", text: "<@UB> can you file the GST return this week?" } })).status, 200);
// In a private channel the co-founder is not in, even though it mentions them.
assert.equal((await post({ type: "event_callback", team_id: "T123", event_id: "Ev3", event: { type: "message", channel: "G1", channel_type: "group", user: "U9", ts: "1765200200.000100", text: "<@UB> see the board meeting numbers" } })).status, 200);
// A DM between someone else and the co-founder.
assert.equal((await post({ type: "event_callback", team_id: "T123", event_id: "Ev4", event: { type: "message", channel: "D2", channel_type: "im", user: "U9", ts: "1765200300.000100", text: "Private: the invoice for your flat is due" } })).status, 200);
const gst = await waitFor("co-founder's GST task", async () => (await owner.query("SELECT * FROM tasks WHERE title = 'File GST return'")).rows[0]);
await waitFor("co-founder's DM", async () => (await rawCount(wsB)) === 2);
await sleep(1500);
assert.equal(gst.workspace_id, wsB, "the mention went to the co-founder's space");
assert.equal(await rawCount(ws), aBefore, "I got none of: a mention of someone else, a private channel's message, their DM");
assert.equal((await owner.query("SELECT count(*)::int AS n FROM raw_messages WHERE body LIKE '%board meeting%'")).rows[0].n, 0, "nobody got the private channel message they are not part of");
const bTitles = (await owner.query("SELECT title FROM tasks WHERE workspace_id = $1 ORDER BY title", [wsB])).rows.map((r) => r.title);
assert.deepEqual(bTitles, ["File GST return", "Pay vendor invoice"]);
const gstRaw = (await owner.query("SELECT subject, reply_meta FROM raw_messages WHERE workspace_id = $1 AND body LIKE '%GST%'", [wsB])).rows[0];
assert.equal(gstRaw.subject, "Slack #marketing", "shows which channel it came from");

// The co-founder's API sees only their own space.
const listB = (await apiAs(cookieB, "/api/tasks/list")).data;
assert.deepEqual(listB.tasks.map((t) => t.title).sort(), ["File GST return", "Pay vendor invoice"]);
assert.deepEqual(listB.people.map((p) => p.name), ["Co Founder"]);
assert.equal(listB.connections.length, 1);
const listA = await api("/api/tasks/list");
assert.ok(!listA.tasks.some((t) => ["File GST return", "Pay vendor invoice"].includes(t.title)), "I do not see the co-founder's tasks");
const gstListed = listB.tasks.find((t) => t.title === "File GST return");
assert.equal(gstListed.origin.channel_name, "marketing");

// Every way of touching my things with the co-founder's sign-in fails, and changes nothing.
const sentBefore = (await sent()).length;
assert.equal((await apiAs(cookieB, `/api/tasks/${deck.id}`, { title: "hacked", status: "done" }, "PATCH")).status, 404);
assert.equal((await apiAs(cookieB, `/api/tasks/${deck.id}/reply`, { text: "hacked" })).status, 400);
assert.equal((await apiAs(cookieB, `/api/tasks/${deck.id}/reply`)).data.channel, null);
assert.equal((await apiAs(cookieB, `/api/tasks/${deck.id}/draft`, {})).status, 400);
assert.equal((await apiAs(cookieB, "/api/board/move", { id: deck.id, status: "done", order: [deck.id] })).status, 404);
await apiAs(cookieB, "/api/today/reorder", { order: [deck.id, mom.id], moved: deck.id });
const rohitPerson = list.people.find((p) => p.name === "Rohit");
assert.equal((await apiAs(cookieB, "/api/people", { id: rohitPerson.id, email: "evil@x.com" }, "PATCH")).status, 404);
assert.equal((await apiAs(cookieB, `/api/tasks/${gst.id}`, { owner_id: rohitPerson.id }, "PATCH")).status, 400, "cannot assign to my people");
assert.equal((await apiAs(cookieB, "/api/connections", { provider: "slack", account_ref: "T123:UME" }, "DELETE")).status, 404);
assert.equal((await apiAs(cookieB, "/api/whatsapp/connect", { phone_number_id: "1234567890", access_token: "EAAG-someone-elses-token-000" })).status, 409, "cannot take over my WhatsApp number");
const deckNow = await taskByTitle("Send investor deck to Priya");
assert.ok(deckNow, "my task kept its title");
assert.notEqual(deckNow.status, "done", "the co-founder could not complete my task");
await owner.query(`INSERT INTO wa_groups (workspace_id, jid, subject, watched) VALUES ($1, '120363@g.us', 'Ops team', true)`, [ws]);
assert.equal((await apiAs(cookieB, "/api/whatsapp/bridge", { jid: "120363@g.us", watched: false })).status, 404, "cannot change my WhatsApp groups");
assert.deepEqual((await apiAs(cookieB, "/api/whatsapp/bridge")).data.groups, [], "cannot see my WhatsApp groups");
assert.equal((await sent()).length, sentBefore, "nothing was sent");
const askB = await apiAs(cookieB, "/api/ask", { question: "What's pending?" });
assert.equal(askB.status, 200);
const lastAsk = (await (await fetch(`${FAKE}/_prompts`)).json()).filter((p) => p.system.includes("answer")).at(-1);
assert.ok(!lastAsk.user.includes("investor deck") && !lastAsk.user.includes("Call Mom"), "Claude was never shown my tasks for their question");
assert.ok(lastAsk.user.includes("GST"));
console.log("ok: privacy between two founders in one Slack team (intake, list, edit, reply, draft, board, people, ask)");

// The co-founder replies on Slack: in #marketing, in the thread, as themselves.
assert.deepEqual((await apiAs(cookieB, `/api/tasks/${gst.id}/reply`, { text: "On it" })).data, { ok: true, channel: "slack" });
const bReply = (await sent()).at(-1);
assert.deepEqual([bReply.to, bReply.thread_ts, bReply.auth, bReply.text], ["C1", "1765200100.000100", "Bearer xoxp-fake-b", "On it"]);
assert.match((await apiAs(cookieB, `/api/tasks/${gst.id}/reply`)).data.where, /Slack #marketing, in the same thread, as you/);
console.log("ok: slack reply in the right channel and thread, as the right person");

// ==== Gmail: reply-all to the right people, in the same thread ====
await owner.query(`UPDATE people SET email = 'ujjawal.jain@pinaca.org' WHERE workspace_id = $1 AND is_me`, [ws]);
await saveConnection(ws, "google", "ujjawal.jain@pinaca.org", { refresh_token: "rt-fake", scope: "openid email gmail.readonly gmail.send" });
const mailRaw = (await owner.query(
  `INSERT INTO raw_messages (workspace_id, source, external_id, thread_ref, sender, sender_name, subject, body, received_at, status, reply_meta)
   VALUES ($1, 'gmail', 'gm-1', 'thr-1', 'priya@acme.com', 'Priya Shah', 'Pilot pricing', 'Can you confirm pricing by Friday?', now(), 'processed', $2) RETURNING id`,
  [ws, { account: "ujjawal.jain@pinaca.org", thread_id: "thr-1", message_id: "<m2@acme.com>", references: "<m1@pinaca.org>", subject: "Pilot pricing",
    from: '"Priya Shah" <priya@acme.com>', reply_to: null, to_list: 'Ujjawal Jain <ujjawal.jain@pinaca.org>, "Ravi, Finance" <ravi@acme.com>',
    cc_list: "legal@acme.com, UJJAWAL.JAIN@pinaca.org, priya@acme.com" }],
)).rows[0].id;
const mailTask = (await owner.query(`INSERT INTO tasks (workspace_id, title, source, status, owner_id) VALUES ($1, 'Confirm pilot pricing', 'gmail', 'todo', (SELECT id FROM people WHERE workspace_id = $1 AND is_me)) RETURNING id`, [ws])).rows[0].id;
await owner.query(`INSERT INTO task_sources (task_id, raw_message_id, workspace_id) VALUES ($1, $2, $3)`, [mailTask, mailRaw, ws]);
const preview = await api(`/api/tasks/${mailTask}/reply`);
assert.deepEqual(preview.to, ['"Priya Shah" <priya@acme.com>']);
assert.deepEqual(preview.cc, ['"Ravi, Finance" <ravi@acme.com>', "legal@acme.com"]);
assert.deepEqual(await api(`/api/tasks/${mailTask}/reply`, { text: "Confirmed: 40k per month." }), { ok: true, channel: "gmail" });
const mail = (await sent()).at(-1);
assert.equal(mail.channel, "gmail");
assert.equal(mail.to, '"Priya Shah" <priya@acme.com>', "to the sender");
assert.equal(mail.cc, '"Ravi, Finance" <ravi@acme.com>, legal@acme.com', "everyone else on the email, never me, never twice");
assert.equal(mail.from, "ujjawal.jain@pinaca.org");
assert.equal(mail.subject, "Re: Pilot pricing");
assert.deepEqual([mail.in_reply_to, mail.references, mail.thread_id], ["<m2@acme.com>", "<m1@pinaca.org> <m2@acme.com>", "thr-1"]);
assert.equal(mail.text, "Confirmed: 40k per month.");
assert.equal(mail.auth, "Bearer ya29.fake-for-rt-fake");
console.log("ok: gmail reply-all with the right To and Cc, same thread");

// ==== People I assign work to see only that work ====
await api("/api/people", { id: rohitPerson.id, email: "rohit@pinaca.org" }, "PATCH");
const rohitUser = (await owner.query(`INSERT INTO users (email, name) VALUES ('rohit@pinaca.org', 'Rohit') RETURNING id`)).rows[0].id;
const wsR = (await owner.query(`INSERT INTO workspaces (name) VALUES ('Rohit') RETURNING id`)).rows[0].id;
await owner.query(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [wsR, rohitUser]);
await owner.query(`INSERT INTO people (workspace_id, name, email, is_me, preferred_channel) VALUES ($1, 'Rohit', 'rohit@pinaca.org', true, 'email')`, [wsR]);
const cookieR = `ftm_session=${sign({ userId: rohitUser, workspaceId: wsR }, 3600)}`;
const rework = await taskByTitle("Rework onboarding emails");
await api(`/api/tasks/${rework.id}`, { owner_id: rohitPerson.id, status: "todo" }, "PATCH");
await api(`/api/tasks/${mom.id}`, { owner_id: rohitPerson.id }, "PATCH"); // a personal task: must stay private
let rAssigned = (await apiAs(cookieR, "/api/assigned")).data.tasks;
assert.deepEqual(rAssigned.map((t) => [t.title, t.assigned_by]), [["Rework onboarding emails", "Pinaca"]], "Rohit sees only work assigned to him");
assert.deepEqual(Object.keys(rAssigned[0]).sort(), ["assigned_by", "due_at", "id", "priority", "source", "status", "title"], "no message text, no other details");
assert.equal((await apiAs(cookieR, "/api/tasks/list")).data.tasks.length, 0, "Rohit's own space is empty");
assert.equal((await apiAs(cookieR, `/api/tasks/${rework.id}`, { title: "x" }, "PATCH")).status, 404, "cannot edit it like an owner");
assert.equal((await apiAs(cookieR, `/api/tasks/${rework.id}/reply`)).data.channel, null, "cannot see where it came from");
assert.equal((await apiAs(cookieR, "/api/assigned", { id: deck.id, status: "done" })).status, 404, "cannot touch tasks not given to him");
assert.equal((await apiAs(cookieR, "/api/assigned", { id: mom.id, status: "done" })).status, 404, "cannot touch personal tasks");
assert.equal((await apiAs(cookieR, "/api/assigned", { id: rework.id, status: "in_progress" })).status, 200);
assert.equal((await taskByTitle("Rework onboarding emails")).status, "in_progress", "and I see his progress");
assert.deepEqual((await apiAs(cookieB, "/api/assigned")).data.tasks, [], "the co-founder was given nothing");
assert.equal((await fetch(`${BASE}/api/assigned`)).status, 401);
await api(`/api/tasks/${mom.id}`, { owner_id: list.people.find((p) => p.is_me).id }, "PATCH");
console.log("ok: assignee sees only tasks given to him, can update status, nothing else");

// ==== WhatsApp groups through the read-only link ====
const { ingestMessages } = await import("../apps/wa-bridge/dist/ingest.js");
const rules = { watchedGroups: new Set(["120363@g.us"]), includeDirect: false };
const now = Math.floor(Date.now() / 1000);
const stored = await ingestMessages(ws, [
  { key: { remoteJid: "120363@g.us", id: "G-1", participant: "919811111111@s.whatsapp.net" }, pushName: "Anil", messageTimestamp: now, message: { conversation: "Please clear the vendor invoice today" } },
  { key: { remoteJid: "999999@g.us", id: "G-2", participant: "919822222222@s.whatsapp.net" }, pushName: "Family", messageTimestamp: now, message: { conversation: "Unwatched group: private family plans" } },
  { key: { remoteJid: "919833333333@s.whatsapp.net", id: "D-1" }, pushName: "Friend", messageTimestamp: now, message: { conversation: "One-to-one chat, not shared" } },
  { key: { remoteJid: "status@broadcast", id: "S-1" }, messageTimestamp: now, message: { conversation: "a status update" } },
], rules, new Map(), async () => "Ops team");
assert.equal(stored, 1, "only the watched group's message is stored");
assert.equal((await owner.query("SELECT count(*)::int AS n FROM raw_messages WHERE body LIKE '%family plans%' OR body LIKE '%not shared%' OR body LIKE '%status update%'")).rows[0].n, 0, "nothing else is stored");
const inv = await waitFor("task from the WhatsApp group", async () => (await owner.query("SELECT * FROM tasks WHERE title = 'Pay vendor invoice' AND workspace_id = $1", [ws])).rows[0]);
const invListed = (await api("/api/tasks/list")).tasks.find((t) => t.id === inv.id);
assert.equal(invListed.can_reply, false, "no sending through the link");
assert.deepEqual(invListed.manual_reply, { group: "Ops team", phone: null });
assert.equal(invListed.origin.group, "Ops team", "shows which group it came from");
const nBefore = (await sent()).length;
const tryReply = await fetch(`${BASE}/api/tasks/${inv.id}/reply`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ text: "x" }) });
assert.equal(tryReply.status, 400, "replies to WhatsApp groups are written by hand");
assert.equal((await sent()).length, nBefore, "nothing sent");
assert.match((await api(`/api/tasks/${inv.id}/draft`, {})).draft, /./, "a draft to copy is still offered");
console.log("ok: whatsapp groups link stores only chosen groups and never sends");

// ---- Nobody muted was ever contacted ----
const muted = (await owner.query("SELECT whatsapp_number, email FROM people WHERE muted")).rows.flatMap((p) => [p.whatsapp_number, p.email]).filter(Boolean);
assert.ok(!(await sent()).some((m) => muted.includes(m.to)), "muted people got nothing");
await owner.end();
console.log("e2e: all checks passed");
process.exit(0); // the imported bridge module keeps database and queue connections open

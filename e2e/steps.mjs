// End-to-end check: signed Slack webhook -> queue -> worker -> Claude (fake) -> tasks.
// Needs: web on $BASE_URL, worker running, fake Claude, a migrated + seeded database.
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { saveConnection } from "@ftm/integrations";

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
await owner.end();
console.log("e2e: all checks passed");

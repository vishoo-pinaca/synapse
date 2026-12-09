// Stand-ins for outside services during tests, on one port (4011):
//   /v1/messages          Claude Messages API, answering by which prompt it sees
//   /v26.0/<id>/messages  WhatsApp Cloud API send
//   /slack/<method>       Slack Web API
//   GET /_sent            everything "sent" to WhatsApp and Slack so far
import http from "node:http";
let calls = 0;
const sent = [];

function claude(r) {
  const sys = typeof r.system === "string" ? r.system : JSON.stringify(r.system);
  const user = JSON.stringify(r.messages);
  if (sys.includes("screen incoming")) return { actionable: true, category: "request", reason: "asks for a deliverable" };
  if (sys.includes("turn a founder")) {
    if (user.includes("Mom")) return { tasks: [
      { title: "Call Mom", details: null, owner: "me", waiting_on: null, due: null, priority: "high", area: "personal", tags: ["family"], confidence: 0.95 } ] };
    if (user.includes("dinner")) return { tasks: [
      { title: "Book dinner with wife", details: null, owner: "me", waiting_on: null, due: null, priority: "medium", area: "personal", tags: ["family"], confidence: 0.95 } ] };
    if (user.includes("contract")) return { tasks: [
      { title: "Review vendor contract", details: null, owner: "me", waiting_on: null, due: null, priority: "medium", area: "work", tags: ["legal"], confidence: 0.9 } ] };
    return { tasks: [
      { title: "Send investor deck to Priya", details: null, owner: "me", waiting_on: null, due: "2026-12-11", priority: "high", area: "work", tags: ["fundraising"], confidence: 0.9 },
      { title: "Rework onboarding emails", details: null, owner: "Rohit", waiting_on: null, due: null, priority: "medium", area: "work", tags: ["product"], confidence: 0.9 } ] };
  }
  if (sys.includes("draft replies")) return { reply: "Thanks, I'll send the deck over by Thursday." };
  if (sys.includes("answer")) {
    const ids = [...user.matchAll(/\\"id\\":\\"([0-9a-f-]{36})\\",\\"title\\":\\"Rework onboarding emails/g)].map((m) => m[1]);
    return { answer: "Rohit has one open task.", task_ids: ids };
  }
  return { duplicate_of: null };
}

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/_sent") return res.end(JSON.stringify(sent));
    if (/^\/v\d+\.\d+\/\d+\/messages$/.test(url.pathname)) {
      const m = JSON.parse(body);
      sent.push({ channel: "whatsapp", to: m.to, text: m.text?.body, reply_to: m.context?.message_id ?? null, auth: req.headers.authorization });
      return res.end(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: "wamid.sent" + sent.length }] }));
    }
    if (url.pathname.startsWith("/slack/")) {
      const method = url.pathname.slice(7);
      const p = Object.fromEntries(new URLSearchParams(body));
      if (method === "chat.postMessage") sent.push({ channel: "slack", to: p.channel, text: p.text, thread_ts: p.thread_ts ?? null, auth: req.headers.authorization });
      if (method === "chat.getPermalink") return res.end(JSON.stringify({ ok: true, permalink: `https://slack.example/${p.channel}/${p.message_ts}` }));
      if (method === "users.info") return res.end(JSON.stringify({ ok: true, user: { real_name: "Priya", profile: { real_name: "Priya" } } }));
      return res.end(JSON.stringify({ ok: true, ts: "1765200001.000200" }));
    }
    calls++;
    const r = JSON.parse(body);
    console.error(`call ${calls}: model=${r.model} effort=${r.output_config?.effort} fallbacks=${JSON.stringify(r.fallbacks ?? null)}`);
    res.end(JSON.stringify({ id: "msg_" + calls, type: "message", role: "assistant", model: r.model, stop_reason: "end_turn", stop_details: null,
      content: [{ type: "text", text: JSON.stringify(claude(r)) }], usage: { input_tokens: 10, output_tokens: 10 } }));
  });
}).listen(4011, () => console.error("fake services on 4011"));

// Stand-ins for outside services during tests, on one port (4011):
//   /v1/messages          Claude Messages API, answering by which prompt it sees
//   /v26.0/<id>/messages  WhatsApp Cloud API send
//   /slack/<method>       Slack Web API
//   GET /_sent            everything "sent" to WhatsApp and Slack so far
import http from "node:http";
let calls = 0;
const sent = [];
let fail = {};
const prompts = []; // every prompt sent to "Claude", to prove what it was (not) shown

// A small Slack team: who is in which conversation. Tokens map to people.
const SLACK_TOKENS = { "xoxp-fake-me": "UME", "xoxp-fake-b": "UB" };
const SLACK_CONVOS = {
  D1: { is_im: true, members: ["UME", "U9"] },
  D2: { is_im: true, members: ["UB", "U9"] },
  C1: { name: "marketing", members: ["UME", "UB", "U9"] },
  G1: { name: "founders-private", members: ["UME", "U9"] },
};

function claude(r) {
  const sys = typeof r.system === "string" ? r.system : JSON.stringify(r.system);
  const user = JSON.stringify(r.messages);
  // A reply to an earlier message: "done" completes the quoted task(s), "Friday" moves the date and raises the priority.
  if (sys.includes("reply to an earlier message")) {
    const ids = [...user.matchAll(/\\"id\\":\\"([0-9a-f-]{36})\\",\\"title\\"/g)].map((m) => m[1]);
    const reply = user.slice(user.lastIndexOf("<message>"));
    const all = (o) => ids.map((task_id) => ({ task_id, status: null, due: null, owner: null, waiting_on: null, priority: null, ...o }));
    if (reply.includes("done")) return { updates: all({ status: "done" }), new_work: false };
    if (reply.includes("Friday")) return { updates: all({ due: "2027-01-01", priority: "urgent" }), new_work: false };
    return { updates: [], new_work: false };
  }
  if (sys.includes("screen incoming")) return { actionable: true, category: "request", reason: "asks for a deliverable" };
  if (sys.includes("turn a founder")) {
    if (user.includes("milk")) return { tasks: [] };
    if (user.includes("Mom")) return { tasks: [
      { title: "Call Mom", details: null, owner: "me", waiting_on: null, due: null, priority: "high", area: "personal", tags: ["family"], confidence: 0.95 } ] };
    if (user.includes("dinner")) return { tasks: [
      { title: "Book dinner with wife", details: null, owner: "me", waiting_on: null, due: null, priority: "medium", area: "personal", tags: ["family"], confidence: 0.95 } ] };
    if (user.includes("GST")) return { tasks: [
      { title: "File GST return", details: null, owner: "me", waiting_on: null, due: null, priority: "high", area: "work", tags: ["finance"], confidence: 0.9 } ] };
    if (user.includes("invoice")) return { tasks: [
      { title: "Pay vendor invoice", details: null, owner: "me", waiting_on: null, due: null, priority: "high", area: "work", tags: ["finance"], confidence: 0.9 } ] };
    if (user.includes("board meeting")) return { tasks: [
      { title: "Prepare board meeting notes", details: null, owner: "me", waiting_on: null, due: null, priority: "high", area: "work", tags: [], confidence: 0.9 } ] };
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
    if (req.method === "GET" && url.pathname === "/_prompts") return res.end(JSON.stringify(prompts));
    // Tests switch on one failure at a time: { slack_post: "not_in_channel" }, { gmail_send: 401 }, { claude: 529 }.
    if (req.method === "POST" && url.pathname === "/_fail") { fail = JSON.parse(body || "{}"); return res.end("{}"); }
    if (url.pathname === "/google/token") {
      const p = Object.fromEntries(new URLSearchParams(body));
      return res.end(JSON.stringify({ access_token: "ya29.fake-for-" + p.refresh_token, expires_in: 3600, scope: "gmail.readonly gmail.send" }));
    }
    if (url.pathname === "/gmail/messages/send" && fail.gmail_send) {
      res.statusCode = fail.gmail_send;
      return res.end(JSON.stringify({ error: { code: fail.gmail_send, message: "Request had invalid authentication credentials." } }));
    }
    if (url.pathname === "/gmail/messages/send") {
      const m = JSON.parse(body);
      const raw = Buffer.from(m.raw, "base64url").toString();
      const [head, b64] = raw.split("\r\n\r\n");
      const headers = Object.fromEntries(head.split("\r\n").map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
      sent.push({ channel: "gmail", to: headers.to, cc: headers.cc ?? null, from: headers.from, subject: headers.subject, in_reply_to: headers["in-reply-to"] ?? null,
        references: headers.references ?? null, thread_id: m.threadId, text: Buffer.from(b64.replace(/\r\n/g, ""), "base64").toString(), auth: req.headers.authorization });
      return res.end(JSON.stringify({ id: "sent1", threadId: m.threadId }));
    }
    if (/^\/v\d+\.\d+\/\d+\/messages$/.test(url.pathname)) {
      const m = JSON.parse(body);
      sent.push({ channel: "whatsapp", to: m.to, text: m.text?.body, reply_to: m.context?.message_id ?? null, auth: req.headers.authorization });
      return res.end(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: "wamid.sent" + sent.length }] }));
    }
    if (url.pathname.startsWith("/slack/")) {
      const method = url.pathname.slice(7);
      const p = Object.fromEntries(new URLSearchParams(body));
      const who = SLACK_TOKENS[(req.headers.authorization ?? "").replace("Bearer ", "")];
      if (method === "chat.postMessage" && fail.slack_post) return res.end(JSON.stringify({ ok: false, error: fail.slack_post }));
      if (method === "chat.postMessage") sent.push({ channel: "slack", to: p.channel, text: p.text, thread_ts: p.thread_ts ?? null, auth: req.headers.authorization });
      if (method === "conversations.info" || method === "conversations.members") {
        const c = SLACK_CONVOS[p.channel];
        // Like Slack: a private conversation you are not in does not exist for you.
        if (!c || !who || (!c.members.includes(who) && (c.is_im || p.channel.startsWith("G")))) return res.end(JSON.stringify({ ok: false, error: "channel_not_found" }));
        if (method === "conversations.members") return res.end(JSON.stringify({ ok: true, members: c.members }));
        return res.end(JSON.stringify({ ok: true, channel: { id: p.channel, name: c.name, is_im: !!c.is_im, is_mpim: false } }));
      }
      if (method === "chat.getPermalink") return res.end(JSON.stringify({ ok: true, permalink: `https://slack.example/${p.channel}/${p.message_ts}` }));
      if (method === "users.info") return res.end(JSON.stringify({ ok: true, user: { real_name: "Priya", profile: { real_name: "Priya" } } }));
      return res.end(JSON.stringify({ ok: true, ts: "1765200001.000200" }));
    }
    // Gemini generateContent (AI_PROVIDER=gemini, GEMINI_API_URL=http://localhost:4011/gemini): same answers as the Claude stand-in.
    const gm = url.pathname.match(/^\/gemini\/models\/([^/:]+):generateContent$/);
    if (gm) {
      if (fail.gemini) {
        res.statusCode = fail.gemini;
        return res.end(JSON.stringify({ error: { code: fail.gemini, status: "UNAVAILABLE", message: "fake failure" } }));
      }
      calls++;
      const g = JSON.parse(body);
      const r = { system: g.systemInstruction?.parts?.[0]?.text ?? "", messages: [{ role: "user", content: g.contents?.[0]?.parts?.[0]?.text ?? "" }] };
      prompts.push({ system: r.system, user: JSON.stringify(r.messages) });
      console.error(`call ${calls}: gemini model=${decodeURIComponent(gm[1])} thinking=${g.generationConfig?.thinkingConfig?.thinkingLevel} schema=${!!g.generationConfig?.responseJsonSchema}`);
      return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(claude(r)) }] }, finishReason: "STOP" }] }));
    }
    if (fail.claude) {
      res.statusCode = fail.claude;
      return res.end(JSON.stringify({ type: "error", error: { type: fail.claude === 401 ? "authentication_error" : "overloaded_error", message: "fake failure" } }));
    }
    calls++;
    const r = JSON.parse(body);
    prompts.push({ system: typeof r.system === "string" ? r.system : JSON.stringify(r.system), user: JSON.stringify(r.messages) });
    console.error(`call ${calls}: model=${r.model} effort=${r.output_config?.effort} fallbacks=${JSON.stringify(r.fallbacks ?? null)}`);
    res.end(JSON.stringify({ id: "msg_" + calls, type: "message", role: "assistant", model: r.model, stop_reason: "end_turn", stop_details: null,
      content: [{ type: "text", text: JSON.stringify(claude(r)) }], usage: { input_tokens: 10, output_tokens: 10 } }));
  });
}).listen(4011, () => console.error("fake services on 4011"));

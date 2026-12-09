// Minimal stand-in for the Messages API: answers by which prompt it sees.
import http from "node:http";
let calls = 0;
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls++;
    const r = JSON.parse(body);
    const sys = typeof r.system === "string" ? r.system : JSON.stringify(r.system);
    let out;
    if (sys.includes("screen incoming")) out = { actionable: true, category: "request", reason: "asks for a deliverable" };
    else if (sys.includes("turn a founder")) out = { tasks: [
      { title: "Send investor deck to Priya", details: null, owner: "me", waiting_on: null, due: "2026-12-11", priority: "high", tags: ["fundraising"], confidence: 0.9 },
      { title: "Rework onboarding emails", details: null, owner: "Rohit", waiting_on: null, due: null, priority: "medium", tags: ["product"], confidence: 0.9 } ] };
    else out = { duplicate_of: null };
    console.error(`call ${calls}: model=${r.model} effort=${r.output_config?.effort} fallbacks=${JSON.stringify(r.fallbacks ?? null)}`);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "msg_" + calls, type: "message", role: "assistant", model: r.model, stop_reason: "end_turn", stop_details: null,
      content: [{ type: "text", text: JSON.stringify(out) }], usage: { input_tokens: 10, output_tokens: 10 } }));
  });
}).listen(4011, () => console.error("fake claude on 4011"));

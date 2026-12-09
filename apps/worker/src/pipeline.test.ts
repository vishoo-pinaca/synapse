import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTask, parseDue, resolvePerson } from "./pipeline.js";

test("due dates are read in the workspace time zone", () => {
  assert.equal(parseDue("2026-12-11", "Asia/Kolkata")?.toISOString(), "2026-12-11T12:30:00.000Z"); // 18:00 IST
  assert.equal(parseDue("2026-12-11T09:30", "Asia/Kolkata")?.toISOString(), "2026-12-11T04:00:00.000Z");
  assert.equal(parseDue("2026-12-11T09:30:00Z", "Asia/Kolkata")?.toISOString(), "2026-12-11T09:30:00.000Z");
  assert.equal(parseDue("next week", "Asia/Kolkata"), null);
  assert.equal(parseDue(null, "Asia/Kolkata"), null);
});

test("impossible dates and times are dropped, not rolled over", () => {
  assert.equal(parseDue("2026-06-31", "Asia/Kolkata"), null);
  assert.equal(parseDue("2026-02-29", "Asia/Kolkata"), null); // not a leap year
  assert.equal(parseDue("2028-02-29", "Asia/Kolkata")?.toISOString(), "2028-02-29T12:30:00.000Z");
  assert.equal(parseDue("2026-12-11T25:00", "Asia/Kolkata"), null);
});

test("names resolve to one person or none, never a guess", () => {
  const ctx = {
    meId: "me",
    people: [
      { id: "me", name: "Ujjawal Jain" },
      { id: "r1", name: "Rohit Sharma" },
      { id: "s1", name: "Sachin Rao" },
      { id: "s2", name: "Sachin Gupta" },
    ],
  };
  assert.equal(resolvePerson(ctx, "me"), "me");
  assert.equal(resolvePerson(ctx, "Ujjawal"), "me");
  assert.equal(resolvePerson(ctx, "rohit"), "r1");
  assert.equal(resolvePerson(ctx, "@Rohit Sharma"), "r1");
  assert.equal(resolvePerson(ctx, "Sachin"), null); // two Sachins: ask, don't guess
  assert.equal(resolvePerson(ctx, "Sachin Gupta"), "s2");
  assert.equal(resolvePerson(ctx, "Priya"), null);
  assert.equal(resolvePerson(ctx, "  "), null);
  assert.equal(resolvePerson(ctx, null), null);
});

test("model output is trimmed to safe sizes", () => {
  const t = cleanTask({
    title: "  Send\n the   deck " + "x".repeat(500), details: "   ", owner: null, waiting_on: null, due: null,
    priority: "high", area: "work", tags: ["Hiring", "hiring", " ", "a", "b", "c"], confidence: 7,
  });
  assert.equal(t.title.length, 200);
  assert.ok(t.title.startsWith("Send the deck"));
  assert.equal(t.details, null);
  assert.equal(t.confidence, 1);
  assert.deepEqual(t.tags, ["hiring", "a", "b"]);
});

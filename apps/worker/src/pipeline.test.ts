import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDue } from "./pipeline.js";

test("due dates are read in the workspace time zone", () => {
  assert.equal(parseDue("2026-12-11", "Asia/Kolkata")?.toISOString(), "2026-12-11T12:30:00.000Z"); // 18:00 IST
  assert.equal(parseDue("2026-12-11T09:30", "Asia/Kolkata")?.toISOString(), "2026-12-11T04:00:00.000Z");
  assert.equal(parseDue("2026-12-11T09:30:00Z", "Asia/Kolkata")?.toISOString(), "2026-12-11T09:30:00.000Z");
  assert.equal(parseDue("next week", "Asia/Kolkata"), null);
  assert.equal(parseDue(null, "Asia/Kolkata"), null);
});

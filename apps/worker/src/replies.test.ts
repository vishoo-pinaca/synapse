import { test } from "node:test";
import assert from "node:assert/strict";
import { canChange, describeChanges, planChanges, replySender, withNote, type QuotedTask } from "./replies.js";
import { parseDue, resolvePerson } from "./pipeline.js";

const task: QuotedTask = {
  id: "t1", title: "Pay vendor invoice", details: null, status: "todo", priority: "medium", area: "work",
  due_at: null, owner_id: "r1", owner_name: "Rohit Sharma", owner_phone: "919811111111", waiting_on_id: null,
};
const people = { meId: "me", people: [{ id: "me", name: "Ujjawal Jain" }, { id: "r1", name: "Rohit Sharma" }, { id: "a1", name: "Anil Rao" }] };
const helpers = (fromMe: boolean) => ({
  fromMe, meId: "me", resolve: (n: string | null) => resolvePerson(people, n), parseDue: (d: string | null) => parseDue(d, "Asia/Kolkata"),
});
const update = (u: object) => ({ task_id: "t1", status: null, due: null, owner: null, waiting_on: null, priority: null, ...u });

test("who wrote the reply, from the bridge and from the bot", () => {
  assert.deepEqual(replySender({ via: "bridge", from_me: true, sender_phone: null }), { fromMe: true, phone: null });
  assert.deepEqual(replySender({ via: "bridge", from_me: false, sender_phone: "919811111111" }), { fromMe: false, phone: "919811111111" });
  assert.deepEqual(replySender({ via: "bridge", from_me: false, sender_phone: null }), { fromMe: false, phone: null });
  assert.deepEqual(replySender({ from: "919891895050", capture: true }), { fromMe: true, phone: "919891895050" });
  assert.deepEqual(replySender({ from: "919812345678", capture: false }), { fromMe: false, phone: "919812345678" });
  assert.deepEqual(replySender(null), { fromMe: false, phone: null });
});

test("only the founder and the task's owner may change a task by replying", () => {
  assert.equal(canChange(task, { fromMe: true, phone: null }), true);
  assert.equal(canChange(task, { fromMe: false, phone: "919811111111" }), true);
  assert.equal(canChange({ owner_phone: "+91 98111 11111" }, { fromMe: false, phone: "919811111111" }), true);
  assert.equal(canChange(task, { fromMe: false, phone: "919822222222" }), false);
  assert.equal(canChange(task, { fromMe: false, phone: null }), false, "a privacy id with no number is nobody");
  assert.equal(canChange({ owner_phone: null }, { fromMe: false, phone: null }), false, "no number on either side is not a match");
  assert.equal(canChange({ owner_phone: null }, { fromMe: false, phone: "919811111111" }), false);
});

test("a reply changes only what it states", () => {
  assert.deepEqual(planChanges(task, update({ status: "done" }), helpers(false)), { status: "done" });
  assert.deepEqual(planChanges(task, update({ status: "todo", priority: "medium" }), helpers(true)), {}, "same values are not changes");
  assert.deepEqual(planChanges(task, undefined, helpers(true)), {});
  const c = planChanges(task, update({ due: "2027-01-01", owner: "Anil", priority: "urgent", waiting_on: "me" }), helpers(true));
  assert.equal(c.due_at?.toISOString(), "2027-01-01T12:30:00.000Z");
  assert.deepEqual([c.owner_id, c.priority, c.waiting_on_id, c.status], ["a1", "urgent", "me", undefined]);
});

test("unknown names and unreadable dates are dropped", () => {
  assert.deepEqual(planChanges(task, update({ owner: "Priya", due: "next week", waiting_on: "nobody" }), helpers(true)), {});
});

test("personal tasks stay with the founder", () => {
  const personal = { ...task, area: "personal", owner_id: "me" };
  assert.deepEqual(planChanges(personal, update({ owner: "Rohit" }), helpers(true)), {});
});

test("the founder acting on a suggestion accepts it; a bare note does not", () => {
  const suggested = { ...task, status: "suggested" };
  assert.deepEqual(planChanges(suggested, update({ priority: "high" }), helpers(true)), { priority: "high", status: "todo" });
  assert.deepEqual(planChanges(suggested, update({ status: "done" }), helpers(true)), { status: "done" });
  assert.deepEqual(planChanges(suggested, update({}), helpers(true)), {});
  assert.deepEqual(planChanges(suggested, update({ priority: "high" }), helpers(false)), { priority: "high" });
});

test("the reply is kept on the task as a dated note", () => {
  const when = new Date("2026-12-30T19:00:00Z"); // 31 Dec in India
  assert.equal(withNote(null, "Anil", when, "Asia/Kolkata", " paid\n today "), "Anil, 31 Dec (WhatsApp reply): paid today");
  assert.equal(withNote("Invoice 42", "Anil", when, "Asia/Kolkata", "paid"), "Invoice 42\n\nAnil, 31 Dec (WhatsApp reply): paid");
  const long = withNote("x".repeat(3990), "Anil", when, "Asia/Kolkata", "y".repeat(900));
  assert.equal(long.length, 4000);
  assert.ok(long.endsWith("…") && long.startsWith("…"), "long replies are cut and the newest note is kept");
});

test("changes read plainly in the confirmation", () => {
  const names = (id: string) => people.people.find((p) => p.id === id)?.name ?? null;
  assert.equal(describeChanges({}, names, "Asia/Kolkata"), "note added");
  assert.equal(describeChanges({ status: "in_progress", owner_id: "a1", priority: "urgent" }, names, "Asia/Kolkata"), "in progress, assigned to Anil Rao, urgent priority");
  assert.match(describeChanges({ due_at: new Date("2027-01-01T12:30:00.000Z") }, names, "Asia/Kolkata"), /^due 1 Jan,? 6:00\s?pm$/i);
});

// Drives the real app in a browser after steps.mjs has filled the database:
// drag to reorder today, drag across the board (mouse and touch), review,
// draft and send a reply. Screenshots go to $SHOTS (default ./shots).
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import pg from "pg";
import { login, PASSWORDS } from "./accounts.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3077";
const FAKE = process.env.FAKE_URL ?? "http://localhost:4011";
const SHOTS = process.env.SHOTS ?? "shots";
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
await owner.connect();
const ws = (await owner.query("SELECT id FROM workspaces WHERE name = 'Pinaca'")).rows[0].id;
const signedIn = await login("ujjawal.jain@pinaca.org", PASSWORDS["ujjawal.jain@pinaca.org"]);
assert.equal(signedIn.status, 200, "sign in");
const cookieValue = signedIn.cookie.slice("ftm_session=".length);
const q = async (sql, args) => (await owner.query(sql, args)).rows;
const task = async (title) => (await q("SELECT * FROM tasks WHERE title = $1", [title]))[0];

// A suggested task for the review screen.
await owner.query(`UPDATE tasks SET status = 'suggested', board_rank = NULL WHERE title = 'Rework onboarding emails'`);
// Make sure today's list has at least three tasks.
await owner.query(`UPDATE tasks SET status = 'todo', completed_at = NULL, priority = 'high' WHERE title IN ('Call Mom', 'Review vendor contract')`);

const browser = await chromium.launch();
const errors = [];
async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
  await ctx.addCookies([{ name: "ftm_session", value: cookieValue, url: BASE }]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return page;
}

/** Mouse drag from one element's grip to a point. */
async function mouseDrag(page, from, toX, toY) {
  const b = await from.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + b.width / 2 + ((toX - b.x - b.width / 2) * i) / 12, b.y + b.height / 2 + ((toY - b.y - b.height / 2) * i) / 12);
  await sleep(150);
  await page.mouse.up();
}

// ---- Desktop: Today ----
const page = await newPage();
await page.goto(BASE);
await page.waitForSelector("text=Today, in your order");
assert.match(await page.textContent("h1"), /, Ujjawal$/);
await page.waitForSelector("[data-dnd-id]");
await page.screenshot({ path: `${SHOTS}/1-today.png`, fullPage: true });

const todayList = page.locator("main .list").first();
let before = await todayList.locator("[data-dnd-id] .title").allTextContents();
assert.ok(before.length >= 3, `today has ${before.length} tasks`);
const lastGrip = todayList.locator("[data-dnd-id]").last().locator(".grip");
const firstBox = await todayList.locator("[data-dnd-id]").first().boundingBox();
const reorder = page.waitForResponse((r) => r.url().endsWith("/api/today/reorder"));
await mouseDrag(page, lastGrip, firstBox.x + 100, firstBox.y + 4);
assert.equal((await reorder).status(), 200);
let after = await todayList.locator("[data-dnd-id] .title").allTextContents();
assert.equal(after[0], before[before.length - 1], "dragged task is now first");
await page.reload();
await page.waitForSelector("[data-dnd-id]");
assert.deepEqual(await page.locator("main .list").first().locator("[data-dnd-id] .title").allTextContents(), after, "order survives reload");
console.log("ok: drag to reorder today (mouse)");

// Keyboard: arrow down on the first grip moves it to second.
await page.locator("main .list").first().locator("[data-dnd-id]").first().locator(".grip").focus();
const kb = page.waitForResponse((r) => r.url().endsWith("/api/today/reorder"));
await page.keyboard.press("ArrowDown");
await kb;
const afterKey = await page.locator("main .list").first().locator("[data-dnd-id] .title").allTextContents();
assert.equal(afterKey[1], after[0], "arrow key moves down");
console.log("ok: keyboard reorder");

// Drag from Up next into today.
const upNext = page.locator("main .list").nth(1);
if (await upNext.locator("[data-dnd-id]").count()) {
  const t = await upNext.locator("[data-dnd-id] .title").first().textContent();
  const target = await page.locator("main .list").first().locator("[data-dnd-id]").first().boundingBox();
  const add = page.waitForResponse((r) => r.url().endsWith("/api/today/reorder"));
  await mouseDrag(page, upNext.locator("[data-dnd-id]").first(), target.x + 100, target.y + 4);
  await add;
  assert.equal((await page.locator("main .list").first().locator("[data-dnd-id] .title").allTextContents())[0], t);
  console.log("ok: drag from up next into today");
}

// ---- Board ----
await page.click("role=tab[name=Board]");
await page.waitForSelector(".board");
await page.screenshot({ path: `${SHOTS}/2-board.png`, fullPage: true });
const contractCard = page.locator(".col", { hasText: "To do" }).locator("[data-dnd-id]", { hasText: "Review vendor contract" });
const progressCol = await page.locator(".col", { hasText: "In progress" }).boundingBox();
const move = page.waitForResponse((r) => r.url().endsWith("/api/board/move"));
await mouseDrag(page, contractCard, progressCol.x + progressCol.width / 2, progressCol.y + 80);
assert.equal((await move).status(), 200);
assert.equal((await task("Review vendor contract")).status, "in_progress");
console.log("ok: board drag between columns (mouse)");

// ---- Review: choose who does it ----
await page.click("role=tab[name=/Review/]");
await page.waitForSelector("text=Needs your decision", { timeout: 5000 }).catch(async (e) => { await page.screenshot({ path: `${SHOTS}/fail-review.png`, fullPage: true }); throw e; });
await page.screenshot({ path: `${SHOTS}/3-review.png`, fullPage: true });
const card = page.locator("article", { hasText: "Rework onboarding emails" });
const rohit = (await q("SELECT id FROM people WHERE name = 'Rohit'"))[0].id;
await card.locator("select").selectOption(rohit);
await card.locator("text=won't be notified").waitFor();
const assignSaved = page.waitForResponse((r) => r.url().includes("/api/tasks/") && r.request().method() === "PATCH");
await card.locator("button", { hasText: "Assign to Rohit" }).click();
assert.equal((await assignSaved).status(), 200);
await page.waitForSelector("text=Nothing to review");
const rework = await task("Rework onboarding emails");
assert.deepEqual([rework.status, rework.owner_id], ["todo", rohit]);
console.log("ok: review and assign");

// ---- Task sheet: draft and send a reply ----
await page.click("role=tab[name=Board]");
await page.locator("[data-dnd-id]", { hasText: "Send investor deck" }).click();
await page.waitForSelector("role=dialog[name='Task details']");
await page.click("role=button[name=/^Draft/]");
await page.waitForFunction(() => document.querySelector("dialog, .sheet textarea")?.value?.includes("Thursday"));
await page.waitForSelector("[data-testid=reply-target]");
assert.match(await page.textContent("[data-testid=reply-target]"), /Slack DM with .*, as you/, "shows where the reply will go");
await page.screenshot({ path: `${SHOTS}/4-reply.png` });
const sent0 = (await (await fetch(`${FAKE}/_sent`)).json()).length;
await page.click("text=Send on Slack");
await page.waitForSelector("text=Sent on Slack");
const sent = await (await fetch(`${FAKE}/_sent`)).json();
assert.equal(sent.length, sent0 + 1);
assert.deepEqual([sent.at(-1).to, sent.at(-1).thread_ts, sent.at(-1).auth], ["D1", null, "Bearer xoxp-fake-me"], "same DM, as me");
await page.keyboard.press("Escape");
console.log("ok: draft and send reply from the app");

// ---- Ask ----
await page.click("role=tab[name=Ask]");
await page.fill("#ask", "What's pending with Rohit?");
await page.click("form.capture button.primary");
await page.waitForSelector("text=Rohit has one open task.");
await page.screenshot({ path: `${SHOTS}/5-ask.png`, fullPage: true });
console.log("ok: ask");

// ---- Phone: touch drag on the board and today ----
const phone = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
await phone.goto(BASE);
await phone.waitForSelector("[data-dnd-id]");
await phone.screenshot({ path: `${SHOTS}/6-phone-today.png`, fullPage: true });
const cdp = await phone.context().newCDPSession(phone);
async function touchDrag(from, toX, toY, hold = 0, settle = null) {
  const b = await from.boundingBox();
  const x0 = b.x + b.width / 2, y0 = b.y + b.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
  if (hold) await sleep(hold);
  for (let i = 1; i <= 14; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((toX - x0) * i) / 14, y: y0 + ((toY - y0) * i) / 14 }] });
    await sleep(16);
  }
  await sleep(120);
  if (settle) { // pause at the edge so the board scrolls, then come back to the middle
    await sleep(settle.wait);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: settle.x, y: toY }] });
    await sleep(120);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const pList = phone.locator("main .list").first();
const pBefore = await pList.locator("[data-dnd-id] .title").allTextContents();
const top = await pList.locator("[data-dnd-id]").first().boundingBox();
const tr = phone.waitForResponse((r) => r.url().endsWith("/api/today/reorder"));
// Press and hold on the card itself (not the grip), then drag.
await touchDrag(pList.locator("[data-dnd-id]").last().locator(".title"), top.x + 80, top.y + 4, 300);
await tr;
const pAfter = await pList.locator("[data-dnd-id] .title").allTextContents();
assert.equal(pAfter[0], pBefore[pBefore.length - 1], "touch hold-and-drag reorders");
console.log("ok: touch drag on today (phone)");

await phone.tap("role=tab[name=Board]");
await phone.waitForSelector(".board", { timeout: 5000 }).catch(async (e) => { await phone.screenshot({ path: `${SHOTS}/fail-phone-board.png` }); throw e; });
await phone.screenshot({ path: `${SHOTS}/7-phone-board.png` });
const deckCard = phone.locator(".col", { hasText: "To do" }).locator("[data-dnd-id]", { hasText: "Send investor deck" });
await phone.evaluate(() => { const b = document.querySelector(".board"); const c = document.querySelectorAll(".col")[1]; b.scrollLeft = c.offsetLeft - 16; });
await sleep(200);
const doing = phone.locator(".col", { hasText: "In progress" });
const db = await doing.boundingBox();
const bm = phone.waitForResponse((r) => r.url().endsWith("/api/board/move"));
// Grip drag starts at once; dragging to the right edge scrolls the board to the next column.
await touchDrag(deckCard.locator(".grip"), 375, db.y + 80, 0, { wait: 500, x: 200 });
await bm;
const deck = await task("Send investor deck to Priya");
assert.notEqual(deck.status, "todo", "touch drag moved the card to another column");
console.log(`ok: touch drag on board (phone), landed in ${deck.status}`);

// Open the sheet on a phone.
await phone.locator("[data-dnd-id]").first().click();
await phone.waitForSelector("role=dialog[name='Task details']");
await sleep(400);
await phone.screenshot({ path: `${SHOTS}/8-phone-sheet.png` });

assert.deepEqual(errors.filter((e) => !/favicon|manifest/.test(e)), [], "no browser errors");
await browser.close();
await owner.end();
console.log("ui: all checks passed");

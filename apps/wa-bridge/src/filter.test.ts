import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chatKind, messageText, phoneOf, shouldRead } from "./filter.js";

const rules = { watchedGroups: new Set(["123@g.us"]), includeDirect: false };
const msg = (jid: string) => ({ key: { remoteJid: jid, id: "x" }, message: { conversation: "hi" } });

test("reads only watched groups", () => {
  assert.equal(shouldRead(msg("123@g.us"), rules), true);
  assert.equal(shouldRead(msg("999@g.us"), rules), false);
});

test("one-to-one chats only when turned on; never status or channels", () => {
  assert.equal(shouldRead(msg("919800000000@s.whatsapp.net"), rules), false);
  assert.equal(shouldRead(msg("919800000000@s.whatsapp.net"), { ...rules, includeDirect: true }), true);
  assert.equal(shouldRead(msg("status@broadcast"), { ...rules, includeDirect: true }), false);
  assert.equal(shouldRead(msg("1203@newsletter"), { ...rules, includeDirect: true }), false);
  assert.equal(chatKind("abc@lid"), "direct");
});

test("text from plain, extended, captions and disappearing messages", () => {
  assert.equal(messageText({ conversation: " send the deck " }), "send the deck");
  assert.equal(messageText({ extendedTextMessage: { text: "see link" } }), "see link");
  assert.equal(messageText({ imageMessage: { caption: "invoice" } }), "invoice");
  assert.equal(messageText({ ephemeralMessage: { message: { conversation: "secret" } } }), "secret");
  assert.equal(messageText({ imageMessage: {} }), null);
  assert.equal(messageText({ reactionMessage: { text: "👍" } }), null);
});

test("phone numbers from JIDs", () => {
  assert.equal(phoneOf("919891895050:12@s.whatsapp.net"), "919891895050");
  assert.equal(phoneOf("abc@lid"), null);
});

test("the bridge never sends: no send calls anywhere in its code", () => {
  const src = ["./index.js", "./ingest.js"].map((f) => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
  for (const call of ["sendMessage(", "readMessages(", "sendPresenceUpdate(", "sendReceipt("]) {
    assert.ok(!src.includes(`sock.${call}`), `found sock.${call}`);
  }
});

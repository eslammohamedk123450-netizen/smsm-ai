// Conversation is not a cache.
//
// The owner overruled the canned table: greetings, thanks, ok, laughter and goodnights go to the
// model with the persona layer every time, so the person is talking to her and not to a table. These
// tests hold the refusal at every door the cache has: the static table, the candidate filter that
// decides what is stored, and the lookup that serves stored pairs.
//
// Run with: node --experimental-strip-types --test supabase/functions/_shared/quick_replies_cache.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  isConversationalMessage,
  isQuickReplyCandidate,
  lookupStaticQuickReply,
} from "./quick_replies_cache.ts";

const CONVERSATION = [
  "مساء الخير",
  "صباح الخير يا سولينا",
  "ازيك",
  "عامل ايه",
  "ايه الاخبار",
  "تصبح على خير",
  "تصبحي على خير",
  "شكرا",
  "شكرا جدا",
  "تمام",
  "ماشي",
  "اوكي",
  "ههههه",
  "السلام عليكم",
  "hello",
  "ok",
  "thank you",
];

test("conversation is recognised as conversation, in either script", () => {
  for (const message of CONVERSATION) {
    assert.equal(isConversationalMessage(message), true, `expected conversation: ${message}`);
  }
});

test("a request is not conversation, even when it opens with a greeting", () => {
  for (const message of [
    "مساء الخير، ابعت إيميل لسامي",
    "ازيك، اقرأ آخر إيميل في الجيميل",
    "اقرأ آخر إيميل في الجيميل",
    "بكام كيلو اللحمة البلدى النهاردة في مصر؟",
    "شكرا، بس عايز أعرف الفرق بين API و Webhook",
  ]) {
    assert.equal(isConversationalMessage(message), false, `expected a request: ${message}`);
  }
});

test("no conversational message is answered from the static table", () => {
  for (const message of CONVERSATION) {
    assert.equal(lookupStaticQuickReply(message), null, `the table must not answer: ${message}`);
  }
});

test("no conversational message is ever stored for replay", () => {
  for (const message of CONVERSATION) {
    assert.equal(isQuickReplyCandidate(message), false, `must not be stored: ${message}`);
  }
});

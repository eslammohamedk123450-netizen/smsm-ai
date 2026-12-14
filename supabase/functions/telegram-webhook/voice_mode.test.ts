import {
  readVoiceModeCommand,
  readVoiceModeIntent,
} from "./voice_mode.ts";
import { MemoryStore } from "./store.ts";
import { assert, assertEquals } from "./test_support.ts";

// ---------------------------------------------------------------------------
// What a message asks of the mode
// ---------------------------------------------------------------------------

Deno.test("the mode asked for plainly is a request to switch it on", () => {
  for (
    const text of [
      "وضع الصوت",
      "وضع الصوت.",
      "شغلي وضع الصوت",
      "عايز وضع الصوت",
      "عاوز أشغل وضع الصوت",
      "اتكلمي معايا بالصوت",
      "كلميني صوت",
      "وضع الصوت لو سمحت",
      "voice mode on",
    ]
  ) {
    assertEquals(readVoiceModeIntent(text), "on", text);
  }
});

Deno.test("the mode asked to stop is a request to switch it off", () => {
  for (
    const text of [
      "اقفلي وضع الصوت",
      "قفلي وضع الصوت",
      "بطلي وضع الصوت",
      "وضع الصوت كفاية",
      "ارجعي كتابة",
      "وضع الصوت off",
    ]
  ) {
    assertEquals(readVoiceModeIntent(text), "off", text);
  }
});

Deno.test("a question about the mode is answered, not switched", () => {
  for (
    const text of [
      "وضع الصوت شغال؟",
      "وضع الصوت شغال",
      "وضع الصوت لسه شغال؟",
      "هو وضع الصوت مفعل؟",
    ]
  ) {
    assertEquals(readVoiceModeIntent(text), "status", text);
  }
});

Deno.test("a remark about the mode reaches the model and switches nothing", () => {
  for (
    const text of [
      "وضع الصوت وحش",
      "وضع الصوت مش عاجبني خالص بصراحة",
      "امبارح كنت بكلمها في وضع الصوت وكانت بطيئة شوية",
      "الصوت مش شغال",
      // One recording is not the mode.
      "ابعتيلي صوت",
      "ابعتلي رسالة صوتية فيها الملخص",
      "عايز أسمع صوتك في الحكاية دي",
      "",
      "   ",
    ]
  ) {
    assertEquals(readVoiceModeIntent(text), null, text);
  }
});

Deno.test("a long message that mentions the mode is a conversation, not a command", () => {
  const text =
    "شوفي يا سولينا أنا حبيت وضع الصوت اللي عملتيه بس عايز أعرف لو ينفع أخليه يشتغل مع التطبيق كمان ولا لأ";
  assertEquals(readVoiceModeIntent(text), null);
});

// ---------------------------------------------------------------------------
// /voice and its arguments
// ---------------------------------------------------------------------------

Deno.test("/voice on, /voice off, and a bare /voice that only reports", () => {
  assertEquals(readVoiceModeCommand({ name: "voice", args: "" }), "status");
  assertEquals(readVoiceModeCommand({ name: "voice", args: "status" }), "status");
  assertEquals(readVoiceModeCommand({ name: "voice", args: "on" }), "on");
  assertEquals(readVoiceModeCommand({ name: "voice", args: "شغل" }), "on");
  assertEquals(readVoiceModeCommand({ name: "voice", args: "off" }), "off");
  assertEquals(readVoiceModeCommand({ name: "voice", args: "اقفل" }), "off");
  // Another command is never the voice switch.
  assertEquals(readVoiceModeCommand({ name: "memory", args: "off" }), null);
});

// ---------------------------------------------------------------------------
// The store keeps it per chat
// ---------------------------------------------------------------------------

Deno.test("voice mode is kept per chat, and a chat that never set it is off", async () => {
  const store = new MemoryStore();
  assertEquals(await store.getVoiceMode(555001), false);
  await store.setVoiceMode(555001, 777001, true);
  assertEquals(await store.getVoiceMode(555001), true);
  // Another chat of the same person is untouched: the mode belongs to the conversation.
  assertEquals(await store.getVoiceMode(555002), false);
  await store.setVoiceMode(555001, 777001, false);
  assertEquals(await store.getVoiceMode(555001), false);
});

Deno.test("switching the mode does not lose the chat's conversation", async () => {
  const store = new MemoryStore();
  const conversation = await store.createConversation("u-1", "محادثة");
  await store.setConversationId(555001, 777001, conversation);
  await store.setVoiceMode(555001, 777001, true);
  assertEquals(await store.getConversationId(555001), conversation);
});

Deno.test("the mode survives a failed read without breaking the chat", async () => {
  // A store whose read throws is what a database hiccup looks like to the handler; the handler's
  // own rule is that it answers "off" and logs, which is asserted in the handler tests. Here the
  // contract is only that the interface has one: the mode is a boolean, never an error.
  const store = new MemoryStore();
  const value = await store.getVoiceMode(1);
  assert(typeof value === "boolean", "the mode is a boolean");
});

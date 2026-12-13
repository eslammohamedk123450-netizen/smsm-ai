/**
 * The update parser has to recognise a device approval button, and keep ignoring every
 * other button exactly as before.
 */

import { parseUpdate } from "./updates.ts";
import { assertEquals } from "./test_support.ts";

const JOB_ID = "11111111-1111-4111-8111-111111111111";

function callback(data: string, chatType = "private", isBot = false): Record<string, unknown> {
  return {
    update_id: 7,
    callback_query: {
      id: "cb-7",
      from: { id: 777001, is_bot: isBot, first_name: "Samsam" },
      message: { message_id: 42, chat: { id: 555001, type: chatType } },
      data,
    },
  };
}

Deno.test("a device approval button is parsed with who pressed it", () => {
  const parsed = parseUpdate(callback(`dev:yes:${JOB_ID}`));
  assertEquals(parsed.kind, "callback_query");
  assertEquals(parsed.callbackId, "cb-7");
  assertEquals(parsed.callbackData, `dev:yes:${JOB_ID}`);
  assertEquals(parsed.chatId, 555001);
  assertEquals(parsed.telegramUserId, 777001);
  assertEquals(parsed.messageId, 42);
  assertEquals(parsed.reason, null);
});

Deno.test("any other button keeps the old answer", () => {
  const parsed = parseUpdate(callback("something:else"));
  assertEquals(parsed.kind, "callback_query");
  assertEquals(parsed.reason, "callback queries are not used by this channel yet");
  assertEquals(parsed.telegramUserId, null);
});

Deno.test("a device button pressed in a group is not handled", () => {
  const parsed = parseUpdate(callback(`dev:yes:${JOB_ID}`, "group"));
  assertEquals(parsed.kind, "unsupported");
  assertEquals(parsed.reason, "only one-to-one chats are supported");
});

Deno.test("a device button from a bot is ignored", () => {
  const parsed = parseUpdate(callback(`dev:yes:${JOB_ID}`, "private", true));
  assertEquals(parsed.kind, "unsupported");
  assertEquals(parsed.reason, "button presses from bots are ignored");
});

Deno.test("a message carries no callback fields", () => {
  const parsed = parseUpdate({
    update_id: 8,
    message: {
      message_id: 1,
      chat: { id: 555001, type: "private" },
      from: { id: 777001, is_bot: false },
      text: "موافق",
    },
  });
  assertEquals(parsed.kind, "message");
  assertEquals(parsed.callbackId, null);
  assertEquals(parsed.callbackData, null);
});

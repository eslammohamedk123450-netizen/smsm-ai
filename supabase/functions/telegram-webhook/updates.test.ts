import { parseUpdate } from "./updates.ts";
import { assertEquals, telegramUpdate } from "./test_support.ts";

Deno.test("a private text message is parsed", () => {
  const parsed = parseUpdate(
    telegramUpdate({ text: "ازيك", firstName: "Samsam", username: "smsm" }),
  );
  assertEquals(parsed.kind, "message");
  assertEquals(parsed.chatId, 555001);
  assertEquals(parsed.telegramUserId, 777001);
  assertEquals(parsed.text, "ازيك");
  assertEquals(parsed.username, "smsm");
  assertEquals(parsed.command, null);
});

Deno.test("commands are recognised with and without a bot suffix", () => {
  assertEquals(parseUpdate(telegramUpdate({ text: "/start" })).command, {
    name: "start",
    args: "",
  });
  assertEquals(
    parseUpdate(telegramUpdate({ text: "/link@smsm_ai_bot" })).command,
    { name: "link", args: "" },
  );
  assertEquals(parseUpdate(telegramUpdate({ text: "/new now" })).command, {
    name: "new",
    args: "now",
  });
});

Deno.test("a group message is refused, not half-processed", () => {
  const update = telegramUpdate({ text: "أهلاً" });
  const message = update.message as Record<string, unknown>;
  (message.chat as Record<string, unknown>).type = "group";
  const parsed = parseUpdate(update);
  assertEquals(parsed.kind, "unsupported");
  assertEquals(parsed.reason, "only one-to-one chats are supported");
});

Deno.test("messages from other bots are ignored", () => {
  const update = telegramUpdate({ text: "ping" });
  const message = update.message as Record<string, unknown>;
  (message.from as Record<string, unknown>).is_bot = true;
  assertEquals(parseUpdate(update).kind, "unsupported");
});

Deno.test("edited messages are ignored", () => {
  const update = telegramUpdate({ text: "تصحيح" });
  const message = update.message as Record<string, unknown>;
  const parsed = parseUpdate({ update_id: 9, edited_message: message });
  assertEquals(parsed.kind, "unsupported");
  assertEquals(parsed.reason, "edited messages are ignored");
});

Deno.test("the largest photo size is the one used", () => {
  const update = telegramUpdate({});
  const message = update.message as Record<string, unknown>;
  delete message.text;
  message.photo = [
    { file_id: "small", file_size: 1000 },
    { file_id: "big", file_size: 90000 },
  ];
  const parsed = parseUpdate(update);
  assertEquals(parsed.attachment?.fileId, "big");
  assertEquals(parsed.attachment?.kind, "photo");
});

Deno.test("a document with a caption keeps both", () => {
  const parsed = parseUpdate(
    telegramUpdate({
      text: "لخص الملف ده",
      document: {
        fileId: "file-1",
        fileName: "notes.md",
        mimeType: "text/markdown",
        fileSize: 2048,
      },
    }),
  );
  assertEquals(parsed.attachment?.fileName, "notes.md");
  assertEquals(parsed.text, "لخص الملف ده");
  assertEquals(parsed.command, null);
});

Deno.test("an update with nothing actionable is unsupported", () => {
  assertEquals(
    parseUpdate({
      update_id: 3,
      message: {
        message_id: 1,
        chat: { id: 1, type: "private" },
        from: { id: 2 },
      },
    }).kind,
    "unsupported",
  );
  assertEquals(
    parseUpdate({ update_id: 4, callback_query: { id: "cb" } }).kind,
    "callback_query",
  );
});

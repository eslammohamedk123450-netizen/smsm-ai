/**
 * Turning a Telegram update into the few facts the channel acts on.
 *
 * Telegram sends one shape for every kind of event; the handler should never
 * walk that JSON itself. Anything the channel does not handle yet (channels,
 * groups, bot senders, callback queries) is recognised here and reported as
 * unsupported rather than being half-processed.
 */

export type AttachmentKind =
  | "document"
  | "photo"
  | "audio"
  | "video"
  | "voice"
  | "animation";

export interface ParsedAttachment {
  kind: AttachmentKind;
  fileId: string;
  fileSize: number;
  fileName: string | null;
  mimeType: string | null;
}

export interface ParsedUpdate {
  updateId: number;
  kind: "message" | "edited_message" | "callback_query" | "unsupported";
  reason: string | null;
  chatId: number | null;
  chatType: string;
  telegramUserId: number | null;
  username: string | null;
  firstName: string | null;
  messageId: number | null;
  text: string | null;
  command: { name: string; args: string } | null;
  attachment: ParsedAttachment | null;
  /** A button press: the id to answer it with, and what it carries. */
  callbackId: string | null;
  callbackData: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseCommand(text: string): { name: string; args: string } | null {
  const match = /^\/([A-Za-z0-9_]{1,32})(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/
    .exec(text.trim());
  if (!match) return null;
  return { name: match[1].toLowerCase(), args: (match[3] ?? "").trim() };
}

function parseAttachment(
  message: Record<string, unknown>,
): ParsedAttachment | null {
  const document = asRecord(message.document);
  if (asString(document.file_id)) {
    return {
      kind: "document",
      fileId: String(document.file_id),
      fileSize: asNumber(document.file_size) ?? 0,
      fileName: asString(document.file_name),
      mimeType: asString(document.mime_type),
    };
  }
  const photos = Array.isArray(message.photo)
    ? message.photo.map(asRecord)
    : [];
  if (photos.length > 0) {
    // Telegram sends the same photo in several sizes; the last one is the largest.
    const largest = photos.reduce((best, candidate) =>
      (asNumber(candidate.file_size) ?? 0) > (asNumber(best.file_size) ?? 0)
        ? candidate
        : best
    );
    return {
      kind: "photo",
      fileId: String(largest.file_id ?? ""),
      fileSize: asNumber(largest.file_size) ?? 0,
      fileName: null,
      mimeType: "image/jpeg",
    };
  }
  for (const kind of ["voice", "audio", "video", "animation"] as const) {
    const payload = asRecord(message[kind]);
    if (asString(payload.file_id)) {
      return {
        kind,
        fileId: String(payload.file_id),
        fileSize: asNumber(payload.file_size) ?? 0,
        fileName: asString(payload.file_name),
        mimeType: asString(payload.mime_type),
      };
    }
  }
  return null;
}

const EMPTY: Omit<ParsedUpdate, "updateId" | "kind" | "reason"> = {
  chatId: null,
  chatType: "",
  telegramUserId: null,
  username: null,
  firstName: null,
  messageId: null,
  text: null,
  command: null,
  attachment: null,
  callbackId: null,
  callbackData: null,
};

export function parseUpdate(raw: unknown): ParsedUpdate {
  const update = asRecord(raw);
  const updateId = asNumber(update.update_id) ?? 0;

  const callback = asRecord(update.callback_query);
  if (asString(callback.id)) {
    const data = asString(callback.data);
    const from = asRecord(callback.from);
    const callbackMessage = asRecord(callback.message);
    const callbackChat = asRecord(callbackMessage.chat);
    const callbackUserId = asNumber(from.id);
    const callbackChatId = asNumber(callbackChat.id);
    // Two families of buttons are handled: a device approval and a connector write the router stopped.
    // Everything else keeps the old answer, so a new kind of button cannot arrive here half-processed.
    if (data && (data.startsWith("dev:") || data.startsWith("cap:")) && callbackUserId && callbackChatId) {
      if (from.is_bot === true) {
        return {
          ...EMPTY,
          updateId,
          kind: "unsupported",
          reason: "button presses from bots are ignored",
        };
      }
      if (String(callbackChat.type ?? "") !== "private") {
        return {
          ...EMPTY,
          updateId,
          kind: "unsupported",
          reason: "only one-to-one chats are supported",
        };
      }
      return {
        ...EMPTY,
        updateId,
        kind: "callback_query",
        reason: null,
        callbackId: asString(callback.id),
        callbackData: data,
        chatId: callbackChatId,
        chatType: "private",
        telegramUserId: callbackUserId,
        username: asString(from.username),
        firstName: asString(from.first_name),
        messageId: asNumber(callbackMessage.message_id),
      };
    }
    return {
      ...EMPTY,
      updateId,
      kind: "callback_query",
      reason: "callback queries are not used by this channel yet",
      callbackId: asString(callback.id),
      callbackData: data,
    };
  }

  const isEdit = !update.message && Boolean(update.edited_message);
  const message = asRecord(update.message ?? update.edited_message);
  if (!message || Object.keys(message).length === 0) {
    return {
      ...EMPTY,
      updateId,
      kind: "unsupported",
      reason: "update carries no message",
    };
  }

  const chat = asRecord(message.chat);
  const from = asRecord(message.from);
  const chatType = String(chat.type ?? "");
  const parsed: ParsedUpdate = {
    ...EMPTY,
    updateId,
    kind: isEdit ? "edited_message" : "message",
    reason: null,
    chatId: asNumber(chat.id),
    chatType,
    telegramUserId: asNumber(from.id),
    username: asString(from.username),
    firstName: asString(from.first_name),
    messageId: asNumber(message.message_id),
    text: asString(message.text) ?? asString(message.caption),
    attachment: parseAttachment(message),
  };

  if (from.is_bot === true) {
    return {
      ...parsed,
      kind: "unsupported",
      reason: "messages from bots are ignored",
    };
  }
  if (chatType !== "private") {
    return {
      ...parsed,
      kind: "unsupported",
      reason: "only one-to-one chats are supported",
    };
  }
  if (isEdit) {
    return {
      ...parsed,
      kind: "unsupported",
      reason: "edited messages are ignored",
    };
  }
  if (parsed.text) parsed.command = parseCommand(parsed.text);
  if (!parsed.text && !parsed.attachment) {
    return {
      ...parsed,
      kind: "unsupported",
      reason: "message carries no text and no supported attachment",
    };
  }
  return parsed;
}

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
  /** Set on a callback_query: the id to answer, and what the button carried. */
  callbackQueryId: string | null;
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
  callbackQueryId: null,
  callbackData: null,
};

export function parseUpdate(raw: unknown): ParsedUpdate {
  const update = asRecord(raw);
  const updateId = asNumber(update.update_id) ?? 0;

  const callback = asRecord(update.callback_query);
  if (asString(callback.id)) {
    // A button tap. Telegram only delivers these from the chat the button was
    // posted in, and forwards drop inline keyboards, so a tap is proof that the
    // chat that owns the button is the chat asking.
    const callbackMessage = asRecord(callback.message);
    const callbackChat = asRecord(callbackMessage.chat);
    const callbackFrom = asRecord(callback.from);
    return {
      ...EMPTY,
      updateId,
      kind: "callback_query",
      reason: null,
      chatId: asNumber(callbackChat.id),
      chatType: String(callbackChat.type ?? ""),
      telegramUserId: asNumber(callbackFrom.id),
      username: asString(callbackFrom.username),
      firstName: asString(callbackFrom.first_name),
      messageId: asNumber(callbackMessage.message_id),
      callbackQueryId: String(callback.id),
      callbackData: asString(callback.data),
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

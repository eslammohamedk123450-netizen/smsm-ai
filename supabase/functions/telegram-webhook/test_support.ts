/**
 * A few assertions, so the function's tests stay dependency-free.
 * (The project's other Deno code pulls nothing from the network in its unit
 * tests either; keeping it that way means `deno test` works on a clean machine.)
 */

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function assertEquals<T>(
  actual: T,
  expected: T,
  message = "values differ",
): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) {
    throw new Error(`${message}\n  actual:   ${left}\n  expected: ${right}`);
  }
}

export function assertIncludes(
  haystack: string,
  needle: string,
  message = "missing text",
): void {
  if (!haystack.includes(needle)) {
    throw new Error(`${message}: expected to find ${JSON.stringify(needle)}`);
  }
}

export function assertNotIncludes(
  haystack: string,
  needle: string,
  message = "unexpected text",
): void {
  if (haystack.includes(needle)) {
    throw new Error(`${message}: did not expect ${JSON.stringify(needle)}`);
  }
}

/** Records every call a stubbed Telegram client receives. */
export interface SentMessage {
  chatId: number;
  text: string;
  markdown: boolean;
  buttons: { text: string; url: string; callbackData?: string }[];
}

export class FakeTelegram {
  readonly sent: SentMessage[] = [];
  readonly edits: { chatId: number; messageId: number; text: string }[] = [];
  readonly actions: { chatId: number; action: string }[] = [];
  readonly answeredCallbacks: { callbackQueryId: string; text?: string }[] = [];
  downloads = new Map<string, Uint8Array>();
  downloadError: string | null = null;

  async sendText(
    chatId: number,
    text: string,
    options: {
      markdown?: boolean;
      buttons?: { text: string; url?: string; callbackData?: string }[];
    } = {},
  ): Promise<number[]> {
    this.sent.push({
      chatId,
      text,
      markdown: options.markdown !== false,
      buttons: (options.buttons ?? []).map((button) => ({
        text: button.text,
        url: button.url ?? "",
        ...(button.callbackData ? { callbackData: button.callbackData } : {}),
      })),
    });
    return [this.sent.length];
  }

  async editText(
    chatId: number,
    messageId: number,
    text: string,
  ): Promise<boolean> {
    this.edits.push({ chatId, messageId, text });
    return true;
  }

  async sendChatAction(chatId: number, action = "typing"): Promise<void> {
    this.actions.push({ chatId, action });
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
  ): Promise<void> {
    this.answeredCallbacks.push({ callbackQueryId, text });
  }

  async downloadFile(
    fileId: string,
  ): Promise<
    { ok: true; file: { bytes: Uint8Array; filePath: string } } | {
      ok: false;
      error: string;
    }
  > {
    if (this.downloadError) return { ok: false, error: this.downloadError };
    const bytes = this.downloads.get(fileId);
    if (!bytes) return { ok: false, error: "no such file" };
    return { ok: true, file: { bytes, filePath: `documents/${fileId}` } };
  }

  readonly reactions: { chatId: number; messageId: number; emoji: string | null }[] = [];
  failReactions = false;

  async setMessageReaction(chatId: number, messageId: number, emoji: string | null): Promise<void> {
    if (this.failReactions) throw new Error("reaction failed");
    this.reactions.push({ chatId, messageId, emoji });
  }

  readonly documents: { chatId: number; filename: string; byteLength: number }[] = [];

  async sendDocument(
    chatId: number,
    filename: string,
    bytes: Uint8Array,
  ): Promise<void> {
    this.documents.push({ chatId, filename, byteLength: bytes.byteLength });
  }

  readonly voices: {
    chatId: number;
    mime: string;
    seconds?: number;
    bytes: number;
  }[] = [];

  async sendVoice(
    chatId: number,
    bytes: Uint8Array,
    mime: string,
    seconds?: number,
  ): Promise<void> {
    this.voices.push({ chatId, mime, seconds, bytes: bytes.byteLength });
  }

  get lastText(): string {
    return this.sent.at(-1)?.text ?? "";
  }
}

export function telegramUpdate(options: {
  updateId?: number;
  chatId?: number;
  userId?: number;
  text?: string;
  firstName?: string;
  username?: string;
  document?: {
    fileId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
  };
  /** A recording, as Telegram sends it: the update carries it as `voice`, not as a document. */
  voice?: {
    fileId: string;
    mimeType?: string;
    fileSize?: number;
    duration?: number;
  };
}): Record<string, unknown> {
  const message: Record<string, unknown> = {
    message_id: 100 + (options.updateId ?? 1),
    date: Math.floor(Date.now() / 1000),
    chat: {
      id: options.chatId ?? 555001,
      type: "private",
      first_name: options.firstName ?? "Samsam",
    },
    from: {
      id: options.userId ?? 777001,
      is_bot: false,
      first_name: options.firstName ?? "Samsam",
      username: options.username,
    },
  };
  if (options.text !== undefined) message.text = options.text;
  if (options.document) {
    message.document = {
      file_id: options.document.fileId,
      file_name: options.document.fileName,
      mime_type: options.document.mimeType,
      file_size: options.document.fileSize,
    };
  }
  if (options.voice) {
    message.voice = {
      file_id: options.voice.fileId,
      mime_type: options.voice.mimeType ?? "audio/ogg",
      file_size: options.voice.fileSize ?? 4,
      duration: options.voice.duration ?? 4,
    };
  }
  return { update_id: options.updateId ?? 1, message };
}

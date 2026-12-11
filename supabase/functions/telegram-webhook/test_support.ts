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
  buttons: { text: string; url?: string; callbackData?: string }[];
  replyToMessageId: number | null;
}

export interface SentVoice {
  chatId: number;
  byteLength: number;
  mimeType: string;
  replyToMessageId: number | null;
}

export class FakeTelegram {
  readonly sent: SentMessage[] = [];
  readonly voices: SentVoice[] = [];
  readonly actions: { chatId: number; action: string }[] = [];
  downloads = new Map<string, Uint8Array>();
  downloadError: string | null = null;
  voiceError: string | null = null;

  async sendText(
    chatId: number,
    text: string,
    options: {
      markdown?: boolean;
      buttons?: { text: string; url?: string; callbackData?: string }[];
      replyToMessageId?: number;
    } = {},
  ): Promise<number[]> {
    this.sent.push({
      chatId,
      text,
      markdown: options.markdown !== false,
      buttons: options.buttons ?? [],
      replyToMessageId: options.replyToMessageId ?? null,
    });
    return [this.sent.length];
  }

  async sendVoice(
    chatId: number,
    bytes: Uint8Array,
    options: { mimeType?: string; replyToMessageId?: number } = {},
  ): Promise<number | null> {
    if (this.voiceError) throw new Error(this.voiceError);
    this.voices.push({
      chatId,
      byteLength: bytes.byteLength,
      mimeType: options.mimeType ?? "audio/mpeg",
      replyToMessageId: options.replyToMessageId ?? null,
    });
    return 900 + this.voices.length;
  }

  async sendChatAction(chatId: number, action = "typing"): Promise<void> {
    this.actions.push({ chatId, action });
  }

  readonly answered: { id: string; text: string | null }[] = [];
  readonly edits: { chatId: number; messageId: number; text: string }[] = [];

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
  ): Promise<void> {
    this.answered.push({ id: callbackQueryId, text: text ?? null });
  }

  async editMessageText(
    chatId: number,
    messageId: number,
    text: string,
  ): Promise<void> {
    this.edits.push({ chatId, messageId, text });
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

  readonly documents: {
    chatId: number;
    filename: string;
    byteLength: number;
    mimeType: string;
  }[] = [];
  documentError: string | null = null;

  async sendDocument(
    chatId: number,
    bytes: Uint8Array,
    options: { filename: string; mimeType?: string },
  ): Promise<number | null> {
    if (this.documentError) throw new Error(this.documentError);
    this.documents.push({
      chatId,
      filename: options.filename,
      byteLength: bytes.byteLength,
      mimeType: options.mimeType ?? "",
    });
    return 700 + this.documents.length;
  }

  get lastText(): string {
    return this.sent.at(-1)?.text ?? "";
  }
}

export function telegramCallback(options: {
  updateId?: number;
  chatId?: number;
  userId?: number;
  messageId?: number;
  data: string;
  firstName?: string;
}): Record<string, unknown> {
  return {
    update_id: options.updateId ?? 1,
    callback_query: {
      id: `cbq-${options.updateId ?? 1}`,
      from: {
        id: options.userId ?? 777001,
        is_bot: false,
        first_name: options.firstName ?? "Samsam",
      },
      chat_instance: "1",
      data: options.data,
      message: {
        message_id: options.messageId ?? 500,
        date: Math.floor(Date.now() / 1000),
        chat: {
          id: options.chatId ?? 555001,
          type: "private",
          first_name: options.firstName ?? "Samsam",
        },
      },
    },
  };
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
  voice?: { fileId: string; fileSize?: number; mimeType?: string };
  photo?: { fileId: string; fileSize?: number };
  video?: { fileId: string; fileName?: string; mimeType?: string; fileSize?: number };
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
      file_size: options.voice.fileSize ?? 4096,
      mime_type: options.voice.mimeType ?? "audio/ogg",
      duration: 4,
    };
  }
  if (options.photo) {
    // Telegram sends the same picture at several sizes; the last one is the largest.
    message.photo = [
      { file_id: `${options.photo.fileId}-small`, file_size: 1, width: 90, height: 90 },
      {
        file_id: options.photo.fileId,
        file_size: options.photo.fileSize ?? 4096,
        width: 1280,
        height: 1280,
      },
    ];
  }
  if (options.video) {
    message.video = {
      file_id: options.video.fileId,
      file_name: options.video.fileName ?? "clip.mp4",
      mime_type: options.video.mimeType ?? "video/mp4",
      file_size: options.video.fileSize ?? 8192,
      duration: 6,
    };
  }
  return { update_id: options.updateId ?? 1, message };
}

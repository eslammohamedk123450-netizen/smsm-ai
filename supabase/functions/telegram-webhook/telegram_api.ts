/**
 * The Bot API client.
 *
 * Everything the channel sends goes through here, so the platform's real limits
 * live in one place: 4096 characters per message, one message per second per
 * chat, 20 MB in, 50 MB out. The bot token is part of every request URL, so this
 * class never puts a URL into an error message or a log line.
 */

import {
  TELEGRAM_CHAT_SEND_INTERVAL_MS,
  TELEGRAM_MAX_INBOUND_FILE_BYTES,
  TELEGRAM_MAX_MESSAGE_CHARS,
  TELEGRAM_MAX_OUTBOUND_FILE_BYTES,
} from "./config.ts";
import { isEntityParseError, toTelegramHtml } from "./markdown.ts";
import { splitMessage } from "./split.ts";

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export class TelegramApiError extends Error {
  readonly method: string;
  readonly status: number;
  readonly description: string;
  readonly retryAfterSeconds: number | null;

  constructor(
    method: string,
    status: number,
    description: string,
    retryAfterSeconds: number | null,
  ) {
    super(`${method} failed (${status}): ${description}`);
    this.name = "TelegramApiError";
    this.method = method;
    this.status = status;
    this.description = description;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface TelegramClientOptions {
  apiBase: string;
  token: string;
  fetchImpl?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  sendIntervalMs?: number;
  logger?: (line: string) => void;
}

export interface InlineButton {
  text: string;
  /** A link button: opens a URL. */
  url?: string;
  /** A callback button: sends a callback_query back to this webhook. */
  callbackData?: string;
}

export interface DownloadedFile {
  bytes: Uint8Array;
  filePath: string;
}

export type DownloadResult = { ok: true; file: DownloadedFile } | {
  ok: false;
  error: string;
};

interface ApiEnvelope {
  ok?: boolean;
  result?: unknown;
  description?: string;
  parameters?: { retry_after?: number };
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class TelegramClient {
  private readonly apiBase: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly sendIntervalMs: number;
  private readonly logger: (line: string) => void;
  /** chat id → earliest time the next message may be sent. */
  private readonly nextSendAt = new Map<number, number>();

  constructor(options: TelegramClientOptions) {
    this.apiBase = options.apiBase.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.sendIntervalMs = options.sendIntervalMs ??
      TELEGRAM_CHAT_SEND_INTERVAL_MS;
    this.logger = options.logger ?? (() => {});
  }

  private endpoint(method: string): string {
    return `${this.apiBase}/bot${this.token}/${method}`;
  }

  /** No URL, no token: only the method, the status and Telegram's own words. */
  private redact(text: string): string {
    return this.token ? text.split(this.token).join("<bot-token>") : text;
  }

  private async waitForChat(chatId: number): Promise<void> {
    const allowedAt = this.nextSendAt.get(chatId) ?? 0;
    const waitMs = allowedAt - this.now();
    if (waitMs > 0) await this.sleep(waitMs);
    this.nextSendAt.set(chatId, this.now() + this.sendIntervalMs);
  }

  private async call(
    method: string,
    payload: Record<string, unknown>,
    attempt = 1,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint(method), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new TelegramApiError(
        method,
        0,
        this.redact(`network error: ${reason}`),
        null,
      );
    }
    let envelope: ApiEnvelope = {};
    try {
      envelope = (await response.json()) as ApiEnvelope;
    } catch {
      envelope = {};
    }
    if (response.ok && envelope.ok !== false) return envelope.result;
    const description = this.redact(
      String(envelope.description ?? response.statusText ?? "request failed"),
    );
    const retryAfter = typeof envelope.parameters?.retry_after === "number"
      ? envelope.parameters.retry_after
      : null;
    if (response.status === 429 && attempt < 2) {
      const waitMs = Math.max(1000, (retryAfter ?? 1) * 1000);
      this.logger(`telegram: rate limited on ${method}, waiting ${waitMs}ms`);
      await this.sleep(waitMs);
      this.nextSendAt.set(
        Number(payload.chat_id ?? 0),
        this.now() + this.sendIntervalMs,
      );
      return await this.call(method, payload, attempt + 1);
    }
    throw new TelegramApiError(
      method,
      response.status,
      description,
      retryAfter,
    );
  }

  async sendChatAction(chatId: number, action = "typing"): Promise<void> {
    try {
      await this.call("sendChatAction", { chat_id: chatId, action });
    } catch (error) {
      // A typing indicator is cosmetic; it must never fail a real answer.
      this.logger(
        `telegram: sendChatAction failed: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Sends one answer, split to the platform's limit, in order, one message per
   * second. Returns the message ids Telegram accepted.
   */
  async sendText(
    chatId: number,
    text: string,
    options: {
      markdown?: boolean;
      buttons?: InlineButton[];
      replyToMessageId?: number;
    } = {},
  ): Promise<number[]> {
    const chunks = splitMessage(text, TELEGRAM_MAX_MESSAGE_CHARS);
    const sent: number[] = [];
    const reply = options.replyToMessageId
      ? {
        reply_parameters: {
          message_id: options.replyToMessageId,
          allow_sending_without_reply: true,
        },
      }
      : {};
    for (const [index, chunk] of chunks.entries()) {
      const isLast = index === chunks.length - 1;
      await this.waitForChat(chatId);
      const useMarkdown = options.markdown !== false;
      let result: unknown;
      try {
        result = await this.call("sendMessage", {
          chat_id: chatId,
          text: useMarkdown ? toTelegramHtml(chunk) : chunk,
          ...(index === 0 ? reply : {}),
          ...(useMarkdown
            ? {
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
            }
            : {}),
          ...(isLast && options.buttons?.length
            ? {
              reply_markup: {
                inline_keyboard: [
                  options.buttons.map((button) =>
                      button.callbackData
                        ? { text: button.text, callback_data: button.callbackData }
                        : { text: button.text, url: button.url ?? "" }
                    ),
                ],
              },
            }
            : {}),
        });
      } catch (error) {
        if (
          useMarkdown && error instanceof TelegramApiError &&
          isEntityParseError(error.description)
        ) {
          this.logger(
            "telegram: entity parse error, resending that chunk as plain text",
          );
          result = await this.call("sendMessage", {
            chat_id: chatId,
            text: chunk,
            ...(index === 0 ? reply : {}),
            ...(isLast && options.buttons?.length
              ? {
                reply_markup: {
                  inline_keyboard: [
                    options.buttons.map((button) =>
                      button.callbackData
                        ? { text: button.text, callback_data: button.callbackData }
                        : { text: button.text, url: button.url ?? "" }
                    ),
                  ],
                },
              }
              : {}),
          });
        } else {
          throw error;
        }
      }
      const messageId = (result as { message_id?: number } | undefined)
        ?.message_id;
      if (typeof messageId === "number") sent.push(messageId);
    }
    return sent;
  }

  /**
   * Stops the spinner on a tapped inline button. Telegram keeps it spinning for
   * a few seconds otherwise, which reads as "the bot is stuck".
   */
  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
  ): Promise<void> {
    try {
      await this.call("answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        ...(text ? { text: text.slice(0, 200) } : {}),
      });
    } catch (error) {
      this.logger(
        `telegram: answerCallbackQuery failed: ${(error as Error).message}`,
      );
    }
  }

  /** Rewrites a message in place, and drops its keyboard unless told to keep it. */
  async editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    options: { keepKeyboard?: boolean } = {},
  ): Promise<void> {
    await this.call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      link_preview_options: { is_disabled: true },
      ...(options.keepKeyboard
        ? {}
        : { reply_markup: { inline_keyboard: [] } }),
    });
  }

  /**
   * Sends a voice note. Telegram accepts OGG/Opus, MP3 or M4A here; the channel
   * sends MP3 from the speech provider as-is, so nothing is re-encoded on the
   * way out.
   */
  async sendVoice(
    chatId: number,
    bytes: Uint8Array,
    options: {
      mimeType?: string;
      replyToMessageId?: number;
      durationSeconds?: number;
      caption?: string;
    } = {},
  ): Promise<number | null> {
    if (bytes.byteLength > TELEGRAM_MAX_OUTBOUND_FILE_BYTES) {
      throw new Error("file exceeds the 50 MB bot upload limit");
    }
    await this.waitForChat(chatId);
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (options.caption) form.set("caption", options.caption.slice(0, 1024));
    if (options.replyToMessageId) {
      form.set(
        "reply_parameters",
        JSON.stringify({
          message_id: options.replyToMessageId,
          allow_sending_without_reply: true,
        }),
      );
    }
    if (typeof options.durationSeconds === "number") {
      form.set("duration", String(Math.max(1, Math.round(options.durationSeconds))));
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const extension = (options.mimeType ?? "audio/mpeg").includes("ogg")
      ? "voice.ogg"
      : "voice.mp3";
    form.set(
      "voice",
      new Blob([copy], { type: options.mimeType ?? "audio/mpeg" }),
      extension,
    );
    const response = await this.fetchImpl(this.endpoint("sendVoice"), {
      method: "POST",
      body: form,
    });
    const envelope = (await response.json().catch(() => ({}))) as ApiEnvelope;
    if (!response.ok || envelope.ok === false) {
      throw new TelegramApiError(
        "sendVoice",
        response.status,
        this.redact(String(envelope.description ?? response.statusText)),
        null,
      );
    }
    const messageId = (envelope.result as { message_id?: number } | undefined)
      ?.message_id;
    return typeof messageId === "number" ? messageId : null;
  }

  /**
   * Sends an audio message. Telegram's voice bubble wants OGG/OPUS; Speechify
   * hands back mp3, so this goes out as an audio message - the player, the
   * duration, the title - and the report says so instead of pretending it is a
   * voice note.
   */
  /**
   * Sends a picture as a picture: full width in the conversation, with a caption
   * that says what it is, the way a person sends a photo. A PDF is never dressed
   * up as one; that still goes out as a document.
   */
  async sendPhoto(
    chatId: number,
    bytes: Uint8Array,
    options: {
      mimeType?: string;
      replyToMessageId?: number;
      caption?: string;
      filename?: string;
    } = {},
  ): Promise<number | null> {
    if (bytes.byteLength > TELEGRAM_MAX_OUTBOUND_FILE_BYTES) {
      throw new Error("file exceeds the 50 MB bot upload limit");
    }
    await this.waitForChat(chatId);
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (options.caption) form.set("caption", options.caption.slice(0, 1024));
    if (options.replyToMessageId) {
      form.set(
        "reply_parameters",
        JSON.stringify({
          message_id: options.replyToMessageId,
          allow_sending_without_reply: true,
        }),
      );
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    form.set(
      "photo",
      new Blob([copy], { type: options.mimeType ?? "image/jpeg" }),
      options.filename ?? "image.jpg",
    );
    const response = await this.fetchImpl(this.endpoint("sendPhoto"), {
      method: "POST",
      body: form,
    });
    const envelope = (await response.json().catch(() => ({}))) as ApiEnvelope;
    if (!response.ok || envelope.ok === false) {
      throw new TelegramApiError(
        "sendPhoto",
        response.status,
        this.redact(String(envelope.description ?? response.statusText)),
        null,
      );
    }
    const messageId = (envelope.result as { message_id?: number } | undefined)
      ?.message_id;
    return typeof messageId === "number" ? messageId : null;
  }

  async sendAudio(
    chatId: number,
    bytes: Uint8Array,
    options: {
      mimeType?: string;
      replyToMessageId?: number;
      durationSeconds?: number;
      caption?: string;
      title?: string;
    } = {},
  ): Promise<number | null> {
    if (bytes.byteLength > TELEGRAM_MAX_OUTBOUND_FILE_BYTES) {
      throw new Error("file exceeds the 50 MB bot upload limit");
    }
    await this.waitForChat(chatId);
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (options.caption) form.set("caption", options.caption.slice(0, 1024));
    if (options.title) form.set("title", options.title.slice(0, 64));
    if (options.replyToMessageId) {
      form.set(
        "reply_parameters",
        JSON.stringify({
          message_id: options.replyToMessageId,
          allow_sending_without_reply: true,
        }),
      );
    }
    if (typeof options.durationSeconds === "number") {
      form.set("duration", String(Math.max(1, Math.round(options.durationSeconds))));
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    form.set(
      "audio",
      new Blob([copy], { type: options.mimeType ?? "audio/mpeg" }),
      "suly-voice.mp3",
    );
    const response = await this.fetchImpl(this.endpoint("sendAudio"), {
      method: "POST",
      body: form,
    });
    const envelope = (await response.json().catch(() => ({}))) as ApiEnvelope;
    if (!response.ok || envelope.ok === false) {
      throw new TelegramApiError(
        "sendAudio",
        response.status,
        this.redact(String(envelope.description ?? response.statusText)),
        null,
      );
    }
    const messageId = (envelope.result as { message_id?: number } | undefined)
      ?.message_id;
    return typeof messageId === "number" ? messageId : null;
  }

  /**
   * Uploads a file the agent made, so it arrives in the chat itself.
   * Returns the message id Telegram assigned, which is the only proof the
   * upload landed.
   */
  async sendDocument(
    chatId: number,
    bytes: Uint8Array,
    options: {
      filename: string;
      mimeType?: string;
      caption?: string;
      replyToMessageId?: number;
    },
  ): Promise<number | null> {
    if (bytes.byteLength > TELEGRAM_MAX_OUTBOUND_FILE_BYTES) {
      throw new Error("file exceeds the 50 MB bot upload limit");
    }
    await this.waitForChat(chatId);
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (options.caption) form.set("caption", options.caption.slice(0, 1024));
    if (options.replyToMessageId) {
      form.set(
        "reply_parameters",
        JSON.stringify({
          message_id: options.replyToMessageId,
          allow_sending_without_reply: true,
        }),
      );
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    form.set(
      "document",
      new Blob([copy], {
        type: options.mimeType ?? "application/octet-stream",
      }),
      options.filename,
    );
    const response = await this.fetchImpl(this.endpoint("sendDocument"), {
      method: "POST",
      body: form,
    });
    const envelope = (await response.json().catch(() => ({}))) as ApiEnvelope;
    if (!response.ok || envelope.ok === false) {
      throw new TelegramApiError(
        "sendDocument",
        response.status,
        this.redact(String(envelope.description ?? response.statusText)),
        null,
      );
    }
    const messageId = (envelope.result as { message_id?: number } | undefined)
      ?.message_id;
    return typeof messageId === "number" ? messageId : null;
  }

  /** Downloads a user's file, refusing anything over Telegram's 20 MB bot limit. */
  async downloadFile(
    fileId: string,
    maxBytes = TELEGRAM_MAX_INBOUND_FILE_BYTES,
  ): Promise<DownloadResult> {
    let info: { file_path?: string; file_size?: number };
    try {
      info = (await this.call("getFile", { file_id: fileId })) as {
        file_path?: string;
        file_size?: number;
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
    const filePath = info.file_path;
    if (!filePath) {
      return { ok: false, error: "Telegram returned no file path" };
    }
    if (typeof info.file_size === "number" && info.file_size > maxBytes) {
      return { ok: false, error: "too_large" };
    }
    let response: Response;
    try {
      response = await this.fetchImpl(
        `${this.apiBase}/file/bot${this.token}/${filePath}`,
      );
    } catch (cause) {
      return {
        ok: false,
        error: this.redact(`network error: ${(cause as Error).message}`),
      };
    }
    if (!response.ok) {
      return { ok: false, error: `download failed (${response.status})` };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) return { ok: false, error: "too_large" };
    return { ok: true, file: { bytes, filePath } };
  }
}

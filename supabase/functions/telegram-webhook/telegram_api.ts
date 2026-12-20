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
  /** Required: a client that falls through to the global fetch is a client whose tests read the
   * network. */
  fetchImpl: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  sendIntervalMs?: number;
  logger?: (line: string) => void;
}

export interface InlineButton {
  text: string;
  url?: string;
  /** Sends this back to the bot instead of opening a link. */
  callbackData?: string;
}

/** reply_markup for one row of buttons: a link, or a button that answers back. */
function inlineKeyboard(
  buttons: InlineButton[] | undefined,
): Record<string, unknown> {
  if (!buttons?.length) return {};
  return {
    reply_markup: {
      inline_keyboard: [
        buttons.map((button) =>
          button.callbackData
            ? { text: button.text, callback_data: button.callbackData }
            : { text: button.text, url: button.url ?? "" }
        ),
      ],
    },
  };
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

/** What the bot's own card says. One copy, and it is the first thing a stranger reads. */
export interface BotProfile {
  name: string;
  shortDescription: string;
  description: string;
}

/**
 * The words on Telegram's card.
 *
 * The card used to read «سولينا، مساعد Suly على تليجرام», which he called «ملخبط الكلام». No
 * English brand in the middle of an Arabic line, no URL (Telegram strips it), and nothing she
 * cannot do today: no voice notes, no photos, no files she cannot read yet.
 */
export const BOT_PROFILE: BotProfile = {
  name: "سولينا",
  shortDescription: "مساعدتك الشخصية: بترد عليك، بتفكر معاك، وبتكتب معاك بالمصري.",
  description: [
    "أنا سولينا، مساعدتك الشخصية على تليجرام.",
    "بكتب معاك بالمصري، وبفكر معاك في أي حاجة: شغل، دراسة، رسايل، أفكار.",
    "قولّي إنت مين، ونبدأ.",
  ].join("\n"),
};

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
    if (typeof options.fetchImpl !== "function") {
      throw new Error("TelegramClient needs an injected fetchImpl: this client must never read over the live network");
    }
    this.fetchImpl = options.fetchImpl;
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

  /**
   * Stops the spinner on a pressed button. Cosmetic: a failure here must never turn a
   * decision the person already made into an error.
   */
  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
  ): Promise<void> {
    try {
      await this.call("answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
      });
    } catch (error) {
      this.logger(
        `telegram: answerCallbackQuery failed: ${(error as Error).message}`,
      );
    }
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
    options: { markdown?: boolean; buttons?: InlineButton[] } = {},
  ): Promise<number[]> {
    const chunks = splitMessage(text, TELEGRAM_MAX_MESSAGE_CHARS);
    const sent: number[] = [];
    for (const [index, chunk] of chunks.entries()) {
      const isLast = index === chunks.length - 1;
      await this.waitForChat(chatId);
      const useMarkdown = options.markdown !== false;
      let result: unknown;
      try {
        result = await this.call("sendMessage", {
          chat_id: chatId,
          text: useMarkdown ? toTelegramHtml(chunk) : chunk,
          ...(useMarkdown
            ? {
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
            }
            : {}),
          ...(isLast ? inlineKeyboard(options.buttons) : {}),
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
            ...(isLast ? inlineKeyboard(options.buttons) : {}),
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
   * What Telegram shows on the bot's own card: the name, the line under it, and the paragraph
   * before Start.
   *
   * Set from inside the function, once per isolate, and only when a value actually differs - so
   * nobody ever handles the bot token to change three strings, and a cold start costs three reads
   * and no writes. A failure is logged and never affects serving.
   */
  async ensureProfile(profile: BotProfile): Promise<void> {
    const current = async (method: string): Promise<Record<string, unknown>> => {
      try {
        const result = await this.call(method, {});
        return (result ?? {}) as Record<string, unknown>;
      } catch (error) {
        this.logger(
          `telegram: ${method} failed: ${(error as Error).message}`,
        );
        return {};
      }
    };
    const wanted: Array<[string, string, unknown]> = [
      ["setMyName", "name", profile.name],
      ["setMyShortDescription", "short_description", profile.shortDescription],
      ["setMyDescription", "description", profile.description],
    ];
    for (const [method, field, value] of wanted) {
      const read = method === "setMyName"
        ? await current("getMyName")
        : await current(
          method === "setMyShortDescription"
            ? "getMyShortDescription"
            : "getMyDescription",
        );
      if (String(read[field] ?? "") === String(value)) continue;
      try {
        await this.call(method, { [field]: value });
        this.logger(`telegram: ${method} applied`);
      } catch (error) {
        this.logger(`telegram: ${method} failed: ${(error as Error).message}`);
      }
    }
  }

  /**
   * Rewrites a message already in the chat, so an answer can grow in place while it is
   * being written. Never throws: a failed edit leaves the previous text on screen, and the
   * caller still has the final delivery to fall back on.
   */
  async editText(
    chatId: number,
    messageId: number,
    text: string,
    options: { markdown?: boolean; buttons?: InlineButton[] } = {},
  ): Promise<boolean> {
    const useMarkdown = options.markdown !== false;
    await this.waitForChat(chatId);
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      text: useMarkdown ? toTelegramHtml(text) : text,
      ...(options.buttons ? { reply_markup: inlineKeyboard(options.buttons) } : {}),
    };
    if (useMarkdown) {
      payload.parse_mode = "HTML";
      payload.link_preview_options = { is_disabled: true };
    }
    try {
      await this.call("editMessageText", payload);
      return true;
    } catch (error) {
      const description = error instanceof TelegramApiError
        ? error.description
        : String(error);
      // Telegram says this when the text it already holds is the text being written; the
      // person is looking at the right thing either way.
      if (/message is not modified/i.test(description)) return true;
      if (
        useMarkdown && error instanceof TelegramApiError &&
        isEntityParseError(description)
      ) {
        try {
          await this.call("editMessageText", {
            chat_id: chatId,
            message_id: messageId,
            text,
          });
          return true;
        } catch (plainError) {
          this.logger(
            `telegram: editMessageText failed: ${
              (plainError as Error).message
            }`,
          );
          return false;
        }
      }
      this.logger(
        `telegram: editMessageText failed: ${(error as Error).message}`,
      );
      return false;
    }
  }

  /** Telegram caps bot uploads at 50 MB; anything larger is refused here, not there. */
  /**
   * A reaction on his own message: the cheapest way to say "I heard you".
   *
   * `null` clears it. It commits nothing, is reversible and stays inside his conversation, and a
   * failed reaction must never cost the turn - so every caller catches.
   */
  async setMessageReaction(chatId: number, messageId: number, emoji: string | null): Promise<void> {
    await this.call("setMessageReaction", {
      chat_id: chatId,
      message_id: messageId,
      reaction: emoji ? [{ type: "emoji", emoji }] : [],
    });
  }

  async sendDocument(
    chatId: number,
    filename: string,
    bytes: Uint8Array,
    caption?: string,
  ): Promise<void> {
    if (bytes.byteLength > TELEGRAM_MAX_OUTBOUND_FILE_BYTES) {
      throw new Error("file exceeds the 50 MB bot upload limit");
    }
    await this.waitForChat(chatId);
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (caption) form.set("caption", caption.slice(0, 1024));
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    form.set(
      "document",
      new Blob([copy], { type: "application/octet-stream" }),
      filename,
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
  }

  /**
   * One recording as a voice message.
   *
   * The Bot API plays .OGG/OPUS, .MP3 and .M4A as a voice message, so the provider's own mp3 is
   * sent as it comes back: no transcoder in the edge runtime. The duration is passed when it is
   * known, because the client draws the waveform from it.
   */
  async sendVoice(
    chatId: number,
    bytes: Uint8Array,
    mime: string,
    seconds?: number,
    caption?: string,
  ): Promise<void> {
    if (bytes.byteLength > TELEGRAM_MAX_OUTBOUND_FILE_BYTES) {
      throw new Error("file exceeds the 50 MB bot upload limit");
    }
    if (!bytes.byteLength) throw new Error("an empty voice message is not sent");
    await this.waitForChat(chatId);
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (caption) form.set("caption", caption.slice(0, 1024));
    if (seconds && seconds > 0) {
      form.set("duration", String(Math.max(1, Math.round(seconds))));
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const extension = mime === "audio/ogg" ? "ogg" : mime === "audio/wav" ? "wav" : "mp3";
    form.set("voice", new Blob([copy], { type: mime }), `voice.${extension}`);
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
    // What the client was actually given. The method's own contract says mp3 plays as a voice
    // message, but whether this file landed as one is Telegram's decision, not ours: the returned
    // Message carries `voice` when it did and `audio` or `document` when it did not. One line, so
    // the difference can be read from the log instead of guessed from a phone.
    const sent = (envelope.result ?? {}) as Record<string, unknown>;
    const landed = sent.voice
      ? "voice"
      : sent.audio
      ? "audio"
      : sent.document
      ? "document"
      : "unknown";
    this.logger(`telegram: sendVoice landed as ${landed}`);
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

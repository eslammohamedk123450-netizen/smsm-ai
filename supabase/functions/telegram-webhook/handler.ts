/**
 * The HTTP surface of the Telegram channel.
 *
 *   POST /                a Telegram update (the webhook)
 *   GET  /health          is the channel configured, nothing secret
 *   GET  /link?t=…        the one-time linking page
 *   GET  /link/callback   where Google sign-in lands
 *   POST /link/complete   the page hands back a session; the link is written
 *
 * The webhook always answers 200 immediately and does the work in the
 * background: Telegram retries anything it does not see answered, and a slow
 * agent answer must not turn into a duplicate answer.
 */

import type { AccountDirectory } from "./account.ts";
import { type AgentFailureCode, askAgent } from "./agent.ts";
import {
  bootStatus,
  type ChannelConfig,
  readiness,
  TELEGRAM_MAX_INBOUND_FILE_BYTES,
} from "./config.ts";
import { copy } from "./copy.ts";
import {
  authorizeUrl,
  challengeFor,
  randomVerifier,
  telegramBotUrl,
} from "./linking.ts";
import type { SessionProvider } from "./session.ts";
import type { Speech } from "./speech.ts";
import { wantsVoice } from "./speech.ts";
import type { ChatMessageRow, LinkRecord, TelegramStore } from "./store.ts";
import type { FetchLike, TelegramClient } from "./telegram_api.ts";
import { type ParsedUpdate, parseUpdate } from "./updates.ts";

export interface HandlerDeps {
  config: ChannelConfig;
  store: TelegramStore;
  telegram: TelegramClient;
  session: SessionProvider;
  /** Optional: the name on the account, used in the greeting after linking. */
  directory?: AccountDirectory;
  /** Optional: voice in and voice out. Without it the channel stays text-only. */
  speech?: Speech;
  fetchImpl?: FetchLike;
  now?: () => number;
  logger?: (line: string) => void;
  /** Runs a task after the response is sent. Edge functions use waitUntil. */
  background?: (task: Promise<void>) => void;
}

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
/**
 * The mint endpoint is called by the web app from its own origin, so it answers
 * with CORS headers. It authenticates with a bearer token, never a cookie, so a
 * wildcard origin cannot be turned into a logged-in request.
 */
const CORS_HEADERS = {
  ...JSON_HEADERS,
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "600",
};

function corsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: CORS_HEADERS,
  });
}
const MAX_HISTORY_MESSAGES = 19;
const MAX_EXTRACTED_CHARS = 12_000;
const TYPING_INTERVAL_MS = 4500;
const SEEN_UPDATES_LIMIT = 500;

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "log",
  "yml",
  "yaml",
  "html",
  "htm",
  "css",
  "js",
  "mjs",
  "ts",
  "tsx",
  "py",
  "sql",
  "xml",
  "ini",
  "env",
  "sh",
]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/** Constant-time comparison for the webhook secret Telegram echoes back. */
export function secretsMatch(
  expected: string,
  received: string | null,
): boolean {
  if (!received) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(expected);
  const b = encoder.encode(received);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

export function isTextLikeFile(
  mimeType: string | null,
  fileName: string | null,
): boolean {
  if (mimeType && /^text\//i.test(mimeType)) return true;
  if (mimeType && /(json|xml|csv|yaml|x-sh|javascript)/i.test(mimeType)) {
    return true;
  }
  const extension = (fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  return TEXT_EXTENSIONS.has(extension);
}

export function conversationTitle(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return `تليجرام · ${clean.slice(0, 48)}`;
}

/**
 * Supabase hands the function the original URL, so the path arrives as
 * /functions/v1/telegram-webhook/link. Everything before the function name is
 * routing the platform already did.
 */
export function routePath(pathname: string): string {
  const marker = "/telegram-webhook";
  const index = pathname.indexOf(marker);
  const rest = index >= 0 ? pathname.slice(index + marker.length) : pathname;
  return rest.replace(/\/+$/, "") || "/";
}

export function createHandler(
  deps: HandlerDeps,
): (request: Request) => Promise<Response> {
  const { config, store, telegram, session } = deps;
  const speech = deps.speech ?? null;
  const fetchImpl: FetchLike = deps.fetchImpl ??
    ((input, init) => fetch(input, init));
  const now = deps.now ?? (() => Date.now());
  const log = deps.logger ?? ((line: string) => console.log(line));
  const background = deps.background ?? ((task: Promise<void>) => {
    task.catch((error) =>
      log(`telegram: background task failed: ${(error as Error).message}`)
    );
  });

  const seenUpdates = new Set<number>();
  const chatQueues = new Map<number, Promise<void>>();
  const status = bootStatus(config);

  const linkUrl = (secret: string): string =>
    `${config.publicBaseUrl}/link?t=${encodeURIComponent(secret)}`;

  function rememberUpdate(updateId: number): boolean {
    if (seenUpdates.has(updateId)) return false;
    seenUpdates.add(updateId);
    if (seenUpdates.size > SEEN_UPDATES_LIMIT) {
      const oldest = seenUpdates.values().next().value;
      if (typeof oldest === "number") seenUpdates.delete(oldest);
    }
    return true;
  }

  /** One conversation at a time per chat: answers stay in the order they were asked. */
  function enqueue(chatId: number, task: () => Promise<void>): Promise<void> {
    const previous = chatQueues.get(chatId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task).catch((error) => {
      log(`telegram: chat ${chatId} task failed: ${(error as Error).message}`);
    });
    chatQueues.set(chatId, next);
    void next.finally(() => {
      if (chatQueues.get(chatId) === next) chatQueues.delete(chatId);
    });
    return next;
  }

  async function withTyping(
    chatId: number,
    work: () => Promise<void>,
  ): Promise<void> {
    await telegram.sendChatAction(chatId);
    const timer = setInterval(() => {
      void telegram.sendChatAction(chatId);
    }, TYPING_INTERVAL_MS);
    try {
      await work();
    } finally {
      clearInterval(timer);
    }
  }

  async function issueLink(
    chatId: number,
    telegramUserId: number,
  ): Promise<void> {
    const since = new Date(now() - config.linkRequestWindowMinutes * 60_000)
      .toISOString();
    const recent = await store.countLinkRequestsSince(telegramUserId, since);
    if (recent >= config.maxLinkRequestsPerWindow) {
      await telegram.sendText(
        chatId,
        copy.linkRateLimited(config.linkRequestWindowMinutes),
      );
      return;
    }
    const request = await store.issueLinkRequest(
      telegramUserId,
      chatId,
      config.linkRequestTtlMinutes,
    );
    // The URL rides on the button, never in the text: he asked for a short
    // message, and a raw link in a chat is noise.
    const url = linkUrl(request.secret);
    await telegram.sendText(
      chatId,
      copy.linkIssued(config.linkRequestTtlMinutes),
      {
        buttons: [{ text: copy.linkButton, url }],
      },
    );
  }

  async function ensureConversation(
    link: LinkRecord,
    chatId: number,
    firstText: string,
  ): Promise<string> {
    const existing = await store.getConversationId(chatId);
    if (existing) return existing;
    const created = await store.createConversation(
      link.userId,
      conversationTitle(firstText),
    );
    await store.setConversationId(chatId, link.telegramUserId, created);
    return created;
  }

  function failureText(code: AgentFailureCode): string {
    return copy.failure[code]();
  }

  async function answer(
    link: LinkRecord,
    chatId: number,
    telegramUserId: number,
    message: string,
    options: { replyToMessageId?: number } = {},
  ): Promise<void> {
    let conversationId = await ensureConversation(link, chatId, message);
    const history: ChatMessageRow[] = await store.recentMessages(
      conversationId,
      MAX_HISTORY_MESSAGES,
    );
    let userMessageId = await store.saveUserMessage(
      conversationId,
      link.userId,
      message,
    );

    let result = await askAgent(
      { config, session, fetchImpl, now },
      {
        userId: link.userId,
        userEmail: link.userEmail,
        conversationId,
        userMessageId,
        history,
        message,
      },
    );

    if (!result.ok && result.code === "conversation") {
      // The thread is gone (deleted in the app, or an old id): start a fresh one
      // rather than making the user do it.
      log(
        `telegram: conversation ${conversationId} is unusable, starting a new one`,
      );
      conversationId = await store.createConversation(
        link.userId,
        conversationTitle(message),
      );
      await store.setConversationId(chatId, telegramUserId, conversationId);
      userMessageId = await store.saveUserMessage(
        conversationId,
        link.userId,
        message,
      );
      result = await askAgent(
        { config, session, fetchImpl, now },
        {
          userId: link.userId,
          userEmail: link.userEmail,
          conversationId,
          userMessageId,
          history: [],
          message,
        },
      );
    }

    if (!result.ok) {
      log(
        `telegram: agent failed for chat ${chatId}: ${result.code} ${result.detail}`,
      );
      await telegram.sendText(chatId, failureText(result.code), {
        markdown: false,
      });
      return;
    }

    // Voice is opt-in, never automatic: a spoken reply spends the owner's
    // ElevenLabs credits. The message itself has to ask for it, whether it
    // arrived as text or as a voice note.
    if (wantsVoice(message) && speech) {
      const spoken = await speech.speak({
        userId: link.userId,
        text: result.text,
      });
      if (spoken.ok) {
        try {
          await telegram.sendVoice(chatId, spoken.bytes, {
            mimeType: spoken.mimeType,
            replyToMessageId: options.replyToMessageId,
          });
          return;
        } catch (error) {
          log(
            `telegram: sendVoice failed, sending text instead: ${
              (error as Error).message
            }`,
          );
        }
      } else {
        log(
          `telegram: speech failed for chat ${chatId}: ${spoken.code} ${spoken.detail}`,
        );
        if (spoken.code === "too_long") {
          await telegram.sendText(chatId, copy.voice.tooLong(), {
            markdown: false,
          });
        }
      }
    }
    await telegram.sendText(chatId, result.text);
  }

  /**
   * A voice note: hear it, show what was heard, then answer it as a message.
   * The transcript is sent as a reply to the voice note so the owner can see
   * what the bot heard - an Arabic transcription that came out wrong should be
   * visible, not buried in a strange answer.
   */
  async function handleVoice(
    update: ParsedUpdate,
    link: LinkRecord,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const attachment = update.attachment as NonNullable<ParsedUpdate["attachment"]>;

    if (attachment.fileSize > TELEGRAM_MAX_INBOUND_FILE_BYTES) {
      await telegram.sendText(chatId, copy.attachment.tooLarge(20), {
        markdown: false,
      });
      return;
    }
    if (!speech) {
      await telegram.sendText(chatId, copy.voice.notHeard(), {
        markdown: false,
      });
      return;
    }
    const download = await telegram.downloadFile(attachment.fileId);
    if (!download.ok) {
      log(`telegram: voice download failed: ${download.error}`);
      await telegram.sendText(chatId, copy.voice.notHeard(), {
        markdown: false,
      });
      return;
    }
    const heard = await speech.transcribe({
      userId: link.userId,
      bytes: download.file.bytes,
      mimeType: attachment.mimeType ?? "audio/ogg",
    });
    if (!heard.ok) {
      log(
        `telegram: transcription failed for chat ${chatId}: ${heard.code} ${heard.detail}`,
      );
      await telegram.sendText(
        chatId,
        heard.code === "empty" ? copy.voice.silent() : copy.voice.notHeard(),
        { markdown: false },
      );
      return;
    }
    log(
      `telegram: heard ${heard.text.length} chars from chat ${chatId} (confidence ${
        heard.confidence ?? "n/a"
      })`,
    );
    await telegram.sendText(chatId, copy.voice.heard(heard.text), {
      markdown: false,
      replyToMessageId: update.messageId ?? undefined,
    });
    await withTyping(
      chatId,
      () =>
        answer(link, chatId, update.telegramUserId as number, heard.text, {
          replyToMessageId: update.messageId ?? undefined,
        }),
    );
  }

  async function describeAttachment(
    attachment: NonNullable<ParsedUpdate["attachment"]>,
  ): Promise<string | null> {
    if (attachment.kind !== "document") return null;
    if (attachment.fileSize > TELEGRAM_MAX_INBOUND_FILE_BYTES) return null;
    if (!isTextLikeFile(attachment.mimeType, attachment.fileName)) return null;
    const download = await telegram.downloadFile(attachment.fileId);
    if (!download.ok) {
      log(`telegram: document download failed: ${download.error}`);
      return null;
    }
    const text = new TextDecoder("utf-8", { fatal: false })
      .decode(download.file.bytes)
      .replace(/\u0000/g, "")
      .trim();
    if (!text) return null;
    const name = attachment.fileName ?? "ملف";
    return `[محتوى الملف: ${name}]\n${text.slice(0, MAX_EXTRACTED_CHARS)}`;
  }

  /**
   * The one-tap handoff, Telegram side: /start <code> arrives from the link the
   * app opened. The code was minted for a signed-in user, so redeeming it links
   * the account without a second sign-in - and the code is spent on the way in.
   */
  async function redeemHandoff(
    code: string,
    update: ParsedUpdate,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const telegramUserId = update.telegramUserId as number;
    const redeemed = await store.redeemHandoffCode(code, telegramUserId);
    if (!redeemed.ok) {
      log(
        `telegram: handoff code refused for chat ${chatId}: ${redeemed.reason}`,
      );
      await telegram.sendText(
        chatId,
        redeemed.reason === "expired"
          ? copy.handoff.expired()
          : redeemed.reason === "used"
          ? copy.handoff.used()
          : copy.handoff.unknown(),
        { markdown: false },
      );
      return;
    }
    await store.saveLink({
      telegramUserId,
      userId: redeemed.userId,
      userEmail: redeemed.userEmail,
      telegramUsername: update.username,
      telegramFirstName: update.firstName,
      linkedAt: new Date(now()).toISOString(),
    });
    await store.setConversationId(chatId, telegramUserId, null);
    log(
      `telegram: linked telegram user ${telegramUserId} to account ${redeemed.userId} through a handoff code`,
    );
    await telegram.sendText(
      chatId,
      copy.linkConfirmed(redeemed.userEmail),
      { markdown: false },
    );
  }

  async function handleCommand(
    update: ParsedUpdate,
    link: LinkRecord | null,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const telegramUserId = update.telegramUserId as number;
    const command = update.command as { name: string; args: string };

    switch (command.name) {
      case "start": {
        // /start <code> is the app's one-tap handoff. An already-linked account
        // is greeted instead: a code must never silently move a chat to a
        // different account.
        if (command.args && !link) {
          await redeemHandoff(command.args, update);
          return;
        }
        // A linked account greets by the name on the account; a stranger greets
        // by the Telegram first name, which is all Telegram gives us.
        const accountName = link && deps.directory
          ? await deps.directory.displayName(link.userId)
          : null;
        await telegram.sendText(
          chatId,
          link
            ? copy.startLinked(link.userEmail, accountName)
            : copy.startUnlinked(update.firstName),
        );
        return;
      }
      case "link":
        if (link) {
          await telegram.sendText(
            chatId,
            copy.linkAlreadyLinked(link.userEmail),
          );
          return;
        }
        await issueLink(chatId, telegramUserId);
        return;
      case "unlink":
        if (!link) {
          await telegram.sendText(chatId, copy.notLinked());
          return;
        }
        await store.deleteLink(telegramUserId);
        await store.setConversationId(chatId, telegramUserId, null);
        await telegram.sendText(chatId, copy.unlinked(), { markdown: false });
        return;
      case "new":
        if (!link) {
          await telegram.sendText(chatId, copy.refusal(), { markdown: false });
          return;
        }
        await store.setConversationId(chatId, telegramUserId, null);
        await telegram.sendText(chatId, copy.newConversation(), {
          markdown: false,
        });
        return;
      case "account":
        if (!link) {
          await telegram.sendText(chatId, copy.refusal(), { markdown: false });
          return;
        }
        await telegram.sendText(
          chatId,
          copy.account(link.userEmail, link.linkedAt),
          { markdown: false },
        );
        return;
      case "help":
        await telegram.sendText(chatId, copy.help(), { markdown: false });
        return;
      default:
        await telegram.sendText(chatId, copy.unknownCommand(), {
          markdown: false,
        });
    }
  }

  async function handleAttachment(
    update: ParsedUpdate,
    link: LinkRecord,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const attachment = update.attachment;
    if (!attachment) return;

    if (attachment.fileSize > TELEGRAM_MAX_INBOUND_FILE_BYTES) {
      await telegram.sendText(chatId, copy.attachment.tooLarge(20), {
        markdown: false,
      });
      return;
    }
    if (attachment.kind === "photo") {
      await telegram.sendText(chatId, copy.attachment.photo(), {
        markdown: false,
      });
      return;
    }
    if (attachment.kind === "voice" || attachment.kind === "audio") {
      await handleVoice(update, link);
      return;
    }
    if (attachment.kind !== "document") {
      await telegram.sendText(chatId, copy.attachment.media(), {
        markdown: false,
      });
      return;
    }
    if (!isTextLikeFile(attachment.mimeType, attachment.fileName)) {
      await telegram.sendText(chatId, copy.attachment.unreadable(), {
        markdown: false,
      });
      return;
    }
    const described = await describeAttachment(attachment);
    if (!described) {
      await telegram.sendText(chatId, copy.attachment.unreadable(), {
        markdown: false,
      });
      return;
    }
    const message = update.text ? `${update.text}\n\n${described}` : described;
    await withTyping(
      chatId,
      () => answer(link, chatId, update.telegramUserId as number, message),
    );
  }

  async function handleUpdate(update: ParsedUpdate): Promise<void> {
    const chatId = update.chatId;
    const telegramUserId = update.telegramUserId;
    if (!chatId || !telegramUserId) return;

    const link = await store.getLink(telegramUserId);
    if (update.command) {
      await handleCommand(update, link);
      return;
    }
    if (!link) {
      // The one thing this channel must never do: answer a stranger as if they
      // were the account holder.
      await telegram.sendText(chatId, copy.refusal(), { markdown: false });
      return;
    }
    if (update.attachment) {
      await handleAttachment(update, link);
      return;
    }
    if (update.text) {
      await withTyping(
        chatId,
        () => answer(link, chatId, telegramUserId, update.text as string),
      );
    }
  }

  async function verifySession(
    accessToken: string,
  ): Promise<{ userId: string; email: string | null } | null> {
    const response = await fetchImpl(`${config.supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      email?: string;
    };
    if (!payload.id) return null;
    return { userId: payload.id, email: (payload.email ?? "").trim() || null };
  }

  function redirect(url: string): Response {
    return new Response(null, { status: 302, headers: { Location: url } });
  }

  /** Sends a chat message without making the caller wait on Telegram. */
  function tellLater(chatId: number, text: string): void {
    background(
      telegram
        .sendText(chatId, text, { markdown: false })
        .then(() => {})
        .catch((error) =>
          log(`telegram: could not send a message: ${(error as Error).message}`)
        ),
    );
  }

  /**
   * GET /link?t=...  The bot's button lands here. There is no page: this
   * project's functions domain answers everything as text/plain, so an HTML page
   * served from here reaches the browser as source. Instead this redirects into
   * the project's own Google sign-in with a PKCE challenge stored against the
   * link, and Google comes back to /link/callback.
   */
  async function renderLink(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const secret = (url.searchParams.get("t") ?? "").trim();
    const botUrl = telegramBotUrl(config.botUsername);
    if (!secret) return redirect(botUrl);

    const peek = await store.peekLinkRequest(secret);
    if (
      !peek || peek.consumedAt ||
      new Date(peek.expiresAt).getTime() <= now()
    ) {
      return redirect(botUrl);
    }

    const verifier = randomVerifier();
    await store.setLinkRequestVerifier(secret, verifier);
    return redirect(
      authorizeUrl({
        supabaseUrl: config.supabaseUrl,
        callbackUrl: `${config.publicBaseUrl}/link/callback?t=${
          encodeURIComponent(secret)
        }`,
        challenge: await challengeFor(verifier),
      }),
    );
  }

  /** Exchanges the one-time code from the sign-in for a session, server-side. */
  async function exchangeCode(
    code: string,
    verifier: string,
  ): Promise<string | null> {
    const response = await fetchImpl(
      `${config.supabaseUrl}/auth/v1/token?grant_type=pkce`,
      {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
      },
    );
    if (!response.ok) {
      log(`telegram: code exchange failed (${response.status})`);
      return null;
    }
    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: string;
    };
    return payload.access_token ?? null;
  }

  /**
   * GET /link/callback?t=...&code=...  Google lands here. The link is spent only
   * after the session behind the code is verified, so a failed sign-in leaves it
   * usable, and the browser is sent back to the bot either way.
   */
  async function renderCallback(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const secret = (url.searchParams.get("t") ?? "").trim();
    const code = (url.searchParams.get("code") ?? "").trim();
    const botUrl = telegramBotUrl(config.botUsername);
    const peek = secret ? await store.peekLinkRequest(secret) : null;
    if (!peek) return redirect(botUrl);

    const refuse = (message: string): Response => {
      tellLater(peek.chatId, message);
      return redirect(botUrl);
    };

    if (peek.consumedAt) return refuse(copy.linkPage.used());
    if (new Date(peek.expiresAt).getTime() <= now()) {
      return refuse(copy.linkPage.expired());
    }
    if (!code || !peek.codeVerifier) return refuse(copy.linkPage.badSession());

    const accessToken = await exchangeCode(code, peek.codeVerifier);
    if (!accessToken) return refuse(copy.linkPage.badSession());

    // Verify before spending the link: a sign-in that cannot be confirmed must
    // leave the link usable for one more try.
    const user = await verifySession(accessToken);
    if (!user) return refuse(copy.linkPage.badSession());

    const consumed = await store.consumeLinkRequest(secret);
    if (!consumed.ok) {
      return refuse(
        consumed.reason === "expired"
          ? copy.linkPage.expired()
          : consumed.reason === "used"
          ? copy.linkPage.used()
          : consumed.reason === "too_many_attempts"
          ? copy.linkPage.tooMany()
          : copy.linkPage.unknown(),
      );
    }

    await store.saveLink({
      telegramUserId: consumed.telegramUserId,
      userId: user.userId,
      userEmail: user.email,
      telegramUsername: null,
      telegramFirstName: null,
      linkedAt: new Date(now()).toISOString(),
    });
    // A new account may have different history: start the Telegram thread clean.
    await store.setConversationId(
      consumed.chatId,
      consumed.telegramUserId,
      null,
    );

    tellLater(consumed.chatId, copy.linkConfirmed(user.email));
    log(
      `telegram: linked telegram user ${consumed.telegramUserId} to account ${user.userId}`,
    );
    return redirect(botUrl);
  }

  /**
   * POST /handoff/mint  The signed-in app asks for a code to open in Telegram.
   *
   * The caller authenticates with the Supabase access token it already holds,
   * so the app needs nothing new from the user and no secret ever crosses the
   * chat. The response carries the code, the t.me link that spends it, and when
   * it dies.
   */
  async function mintHandoff(request: Request): Promise<Response> {
    const header = request.headers.get("authorization") ?? "";
    const token = header.toLowerCase().startsWith("bearer ")
      ? header.slice(7).trim()
      : "";
    if (!token) return corsJson({ ok: false, error: "missing_token" }, 401);
    const user = await verifySession(token);
    if (!user) return corsJson({ ok: false, error: "invalid_token" }, 401);

    const since = new Date(now() - config.handoffWindowMinutes * 60_000)
      .toISOString();
    const recent = await store.countHandoffCodesSince(user.userId, since);
    if (recent >= config.maxHandoffCodesPerWindow) {
      return corsJson(
        {
          ok: false,
          error: "rate_limited",
          retry_after_minutes: config.handoffWindowMinutes,
        },
        429,
      );
    }

    const issued = await store.issueHandoffCode(
      user.userId,
      user.email,
      config.handoffTtlMinutes,
    );
    log(`telegram: minted a handoff code for account ${user.userId}`);
    return corsJson({
      ok: true,
      code: issued.code,
      url: `${telegramBotUrl(config.botUsername)}?start=${
        encodeURIComponent(issued.code)
      }`,
      expires_at: issued.expiresAt,
      expires_in_seconds: config.handoffTtlMinutes * 60,
    });
  }

  async function handleWebhook(request: Request): Promise<Response> {
    if (!status.configured) {
      log(`telegram: update received while not configured (${status.reason})`);
      return json({ ok: true, configured: false, reason: status.reason });
    }
    const secretHeader = request.headers.get("x-telegram-bot-api-secret-token");
    if (
      !config.webhookSecret || !secretsMatch(config.webhookSecret, secretHeader)
    ) {
      log("telegram: rejected an update with a missing or wrong secret token");
      return json({ ok: false, error: "unauthorized" }, 401);
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: true, ignored: "body was not JSON" });
    }

    const update = parseUpdate(payload);
    if (!rememberUpdate(update.updateId)) {
      return json({ ok: true, duplicate: true });
    }
    if (update.kind === "unsupported") {
      log(`telegram: ignoring update ${update.updateId}: ${update.reason}`);
      return json({ ok: true, ignored: update.reason });
    }

    const chatId = update.chatId ?? 0;
    background(enqueue(chatId, () => handleUpdate(update)));
    return json({ ok: true });
  }

  return async function handler(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = routePath(url.pathname);
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (method === "GET" && (path === "/" || path === "/health")) {
      return json({
        ok: true,
        service: "telegram-webhook",
        configured: status.configured,
        reason: status.reason,
        checks: readiness(config),
        limits: {
          message_chars: 4096,
          chat_messages_per_second: 1,
          file_in_mb: 20,
          file_out_mb: 50,
        },
      });
    }
    if (method === "GET" && path === "/link") return await renderLink(request);
    if (method === "POST" && path === "/handoff/mint") {
      return await mintHandoff(request);
    }
    if (method === "GET" && path === "/link/callback") {
      return await renderCallback(request);
    }
    if (method === "POST" && (path === "/" || path === "/webhook")) {
      return await handleWebhook(request);
    }
    return json({ ok: false, error: "not found" }, 404);
  };
}

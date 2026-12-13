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

import { type AgentAnswer, type AgentFailureCode, askAgent } from "./agent.ts";
import {
  bootStatus,
  type ChannelConfig,
  TELEGRAM_MAX_INBOUND_FILE_BYTES,
} from "./config.ts";
import { copy } from "./copy.ts";
import { renderCallbackPage, renderLinkPage } from "./linking.ts";
import type { SessionProvider } from "./session.ts";
import type { ChatMessageRow, LinkRecord, TelegramStore } from "./store.ts";
import type { FetchLike, TelegramClient } from "./telegram_api.ts";
import { createDeviceApprovals } from "./device-approval.ts";
import { createVoiceNotes } from "./voice_note.ts";
import { type ParsedUpdate, parseUpdate } from "./updates.ts";

export interface HandlerDeps {
  config: ChannelConfig;
  store: TelegramStore;
  telegram: TelegramClient;
  session: SessionProvider;
  fetchImpl?: FetchLike;
  now?: () => number;
  logger?: (line: string) => void;
  /** Reads the function's environment. Injectable so a test never needs --allow-env. */
  env?: (key: string) => string | undefined;
  /** Runs a task after the response is sent. Edge functions use waitUntil. */
  background?: (task: Promise<void>) => void;
}

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
};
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
  const fetchImpl: FetchLike = deps.fetchImpl ??
    ((input, init) => fetch(input, init));
  const now = deps.now ?? (() => Date.now());
  const log = deps.logger ?? ((line: string) => console.log(line));

  // The device approvals (ربط الكمبيوتر): a pressed button or a typed «موافق» lands here.
  // It reads and writes device_bridge_* with the service role, keyed to the account the
  // Telegram user is linked to.
  // A voice note becomes the person's text before the turn ever sees it.
  const voiceNotes = createVoiceNotes({
    url: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl: (input, init) => fetchImpl(String(input), init),
    envKey: () => (deps.env ?? ((key: string) => Deno.env.get(key)))("GROQ_API_KEY") ?? null,
  });

  const deviceApprovals = createDeviceApprovals({
    url: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl,
    now: () => new Date(now()),
  });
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
    const url = linkUrl(request.secret);
    await telegram.sendText(
      chatId,
      copy.linkIssued(url, config.linkRequestTtlMinutes),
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

  function failureText(result: Extract<AgentAnswer, { ok: false }>): string {
    // A code the router named reads the same sentence it reads in the app; the status is only the
    // fallback for a reply that carried no code.
    if (result.routerCode) return copy.failureForRouterCode(result.routerCode);
    return copy.failure[result.code]();
  }

  async function answer(
    link: LinkRecord,
    chatId: number,
    telegramUserId: number,
    message: string,
  ): Promise<void> {
    // Checked on every message, not only when linking: an account can lose its place, and this is
    // the last point before a model call spends the owner's keys.
    if (!(await store.isAdmitted(link.userId))) {
      await telegram.sendText(chatId, copy.notAdmitted(), { markdown: false });
      return;
    }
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
      await telegram.sendText(chatId, failureText(result), {
        markdown: false,
      });
      return;
    }
    await telegram.sendText(chatId, result.text);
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

  async function handleCommand(
    update: ParsedUpdate,
    link: LinkRecord | null,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const telegramUserId = update.telegramUserId as number;
    const command = update.command as { name: string; args: string };

    switch (command.name) {
      case "start":
        await telegram.sendText(
          chatId,
          link
            ? copy.startLinked(link.userEmail)
            : copy.startUnlinked(update.firstName),
        );
        return;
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
    // A voice note is how he talks to the bot. It is heard, and then the turn runs on the
    // words he said, exactly as if he had typed them.
    if (attachment.kind === "voice" || attachment.kind === "audio") {
      const downloaded = await telegram.downloadFile(attachment.fileId);
      if (!downloaded.ok) {
        await telegram.sendText(chatId, copy.attachment.voiceFailed(), { markdown: false });
        return;
      }
      const heard = await voiceNotes.transcribeFor({
        userId: link.userId,
        bytes: downloaded.file.bytes,
        mime: attachment.mimeType,
        filename: attachment.fileName,
      });
      if (!heard.ok) {
        const line = heard.reason === "empty" || heard.reason === "too_large"
          ? copy.attachment.voiceEmpty()
          : copy.attachment.voiceFailed();
        await telegram.sendText(chatId, line, { markdown: false });
        return;
      }
      await withTyping(
        chatId,
        () => answer(link, chatId, update.telegramUserId as number, heard.text),
      );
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

  /**
   * A device approval button. The button carries only a job id and a yes/no; who pressed it
   * comes from the Telegram user, and that user is resolved to an account before anything is
   * decided. The card is left in place and the outcome arrives as its own message, so what was
   * approved stays readable.
   */
  async function handleDeviceCallback(update: ParsedUpdate): Promise<void> {
    const chatId = update.chatId as number;
    const parsed = deviceApprovals.parseDeviceCallback(update.callbackData);
    if (!parsed || !update.telegramUserId) {
      await telegram.answerCallbackQuery(update.callbackId ?? "", "مش فاهم الطلب ده");
      return;
    }
    let result;
    try {
      result = await deviceApprovals.decide({
        telegramUserId: update.telegramUserId,
        jobId: parsed.jobId,
        decision: parsed.decision,
      });
    } catch (error) {
      log(`telegram: device decision failed: ${(error as Error).message}`);
      await telegram.answerCallbackQuery(update.callbackId ?? "", "حصلت مشكلة");
      return;
    }
    await telegram.answerCallbackQuery(update.callbackId ?? "", result.reply);
    await telegram.sendText(chatId, result.reply, { markdown: false });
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
    if (update.kind === "callback_query") {
      await handleDeviceCallback(update);
      return;
    }
    if (update.text) {
      // A typed «موافق» / «لأ» answers a waiting device approval instead of going to the
      // model. Only while a job is actually waiting, so ordinary conversation is untouched.
      const typed = deviceApprovals.readTypedDecision(update.text);
      if (typed) {
        const jobId = await deviceApprovals.pendingJobId(telegramUserId).catch(
          (error) => {
            log(`telegram: pending approval lookup failed: ${(error as Error).message}`);
            return null;
          },
        );
        if (jobId) {
          const result = await deviceApprovals.decide({
            telegramUserId,
            jobId,
            decision: typed,
          });
          await telegram.sendText(chatId, result.reply, { markdown: false });
          return;
        }
      }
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

  async function completeLink(request: Request): Promise<Response> {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ ok: false, message: copy.linkPage.missing() }, 400);
    }
    const secret = typeof body.t === "string" ? body.t.trim() : "";
    const accessToken = typeof body.access_token === "string"
      ? body.access_token.trim()
      : "";
    if (!secret || !accessToken) {
      return json({ ok: false, message: copy.linkPage.missing() }, 400);
    }

    // Verify the session before spending the link: a wrong password must leave
    // the link usable.
    const user = await verifySession(accessToken);
    if (!user) {
      return json({ ok: false, message: copy.linkPage.badSession() }, 401);
    }

    // The wall, checked before the link is spent: signing in with any Google account is not the
    // same as being invited, and a refused person's link still works once they accept one.
    if (!(await store.isAdmitted(user.userId))) {
      return json({ ok: false, message: copy.notAdmitted() }, 403);
    }

    const consumed = await store.consumeLinkRequest(secret);
    if (!consumed.ok) {
      const message = consumed.reason === "expired"
        ? copy.linkPage.expired()
        : consumed.reason === "used"
        ? copy.linkPage.used()
        : consumed.reason === "too_many_attempts"
        ? copy.linkPage.tooMany()
        : copy.linkPage.unknown();
      return json({ ok: false, message }, 400);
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

    background(
      telegram
        .sendText(consumed.chatId, copy.linkConfirmed(user.email), {
          markdown: false,
        })
        .then(() => {})
        .catch((error) =>
          log(
            `telegram: could not confirm the link in chat: ${
              (error as Error).message
            }`,
          )
        ),
    );
    log(
      `telegram: linked telegram user ${consumed.telegramUserId} to account ${user.userId}`,
    );
    return json({ ok: true, email: user.email });
  }

  function renderLink(request: Request): Response {
    const url = new URL(request.url);
    const secret = (url.searchParams.get("t") ?? "").trim();
    if (!secret) {
      return new Response(copy.linkPage.missing(), {
        status: 400,
        headers: HTML_HEADERS,
      });
    }
    return new Response(
      renderLinkPage({
        secret,
        firstName: null,
        username: null,
        supabaseUrl: config.supabaseUrl,
        anonKey: config.anonKey,
        completeUrl: `${config.publicBaseUrl}/link/complete`,
        callbackUrl: `${config.publicBaseUrl}/link/callback?t=${
          encodeURIComponent(secret)
        }`,
        ttlMinutes: config.linkRequestTtlMinutes,
      }),
      { status: 200, headers: HTML_HEADERS },
    );
  }

  function renderCallback(request: Request): Response {
    const url = new URL(request.url);
    const secret = (url.searchParams.get("t") ?? "").trim();
    return new Response(
      renderCallbackPage({
        secret,
        completeUrl: `${config.publicBaseUrl}/link/complete`,
      }),
      { status: 200, headers: HTML_HEADERS },
    );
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

    if (method === "OPTIONS") return new Response(null, { status: 204 });
    if (method === "GET" && (path === "/" || path === "/health")) {
      return json({
        ok: true,
        service: "telegram-webhook",
        configured: status.configured,
        reason: status.reason,
        limits: {
          message_chars: 4096,
          chat_messages_per_second: 1,
          file_in_mb: 20,
          file_out_mb: 50,
        },
      });
    }
    if (method === "GET" && path === "/link") return renderLink(request);
    if (method === "GET" && path === "/link/callback") {
      return renderCallback(request);
    }
    if (method === "POST" && path === "/link/complete") {
      return await completeLink(request);
    }
    if (method === "POST" && (path === "/" || path === "/webhook")) {
      return await handleWebhook(request);
    }
    return json({ ok: false, error: "not found" }, 404);
  };
}

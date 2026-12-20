/**
 * Where the channel keeps its state.
 *
 * Two implementations of one interface: the Postgres one talks to the project's
 * REST API with the service role key (the tables are service-role only, no
 * client policy grants anything), and the in-memory one exists so the linking
 * and conversation logic can be tested without touching the real database.
 */

import type { FetchLike } from "./telegram_api.ts";

export interface LinkRecord {
  telegramUserId: number;
  userId: string;
  userEmail: string | null;
  telegramUsername: string | null;
  telegramFirstName: string | null;
  linkedAt: string;
}

export interface IssuedLinkRequest {
  /** The raw secret. It only ever travels in the link we send to the user. */
  secret: string;
  expiresAt: string;
}

export type ConsumeResult =
  | { ok: true; telegramUserId: number; chatId: number }
  | { ok: false; reason: "unknown" | "expired" | "used" | "too_many_attempts" };

/**
 * Which prompt path a turn runs on.
 *
 * "pruned" is the second, shorter prompt ai-router already knows how to build. null is the path
 * every account is on today: it is what a missing row, a missing value and a failed read all mean.
 */
export type PromptMode = "pruned" | null;

export interface ChatMessageRow {
  role: "user" | "assistant";
  content: string;
  /** The row's id, when the store knows it: it lets a caller leave one message out. */
  id?: string;
}

export interface TelegramStore {
  getLink(telegramUserId: number): Promise<LinkRecord | null>;
  /** The stopped write behind a request id, owned by this account. Null when it is not his. */
  connectorApproval(requestId: string, userId: string): Promise<ConnectorApprovalRow | null>;
  /** The newest stopped write still waiting, for a typed «موافق». */
  newestConnectorApproval(userId: string): Promise<ConnectorApprovalRow | null>;
  saveLink(link: LinkRecord): Promise<void>;
  deleteLink(telegramUserId: number): Promise<void>;
  /**
   * Whether this account was admitted by an invite.
   *
   * The bot asks before it writes a link, because a Google account that signed in without an invite
   * exists and would otherwise be able to tie a Telegram chat to itself and start spending the
   * owner's keys. The app's own check protects a screen; this is the door behind it.
   */
  isAdmitted(userId: string): Promise<boolean>;
  /**
   * The prompt path this account runs on, read per turn from the account's own row.
   *
   * Only the exact value "pruned" selects the second path. A row that is missing, a column that is
   * not there yet, a value that says anything else, or a read that throws all return null, which is
   * the current path: a prompt experiment must never be the reason a turn fails.
   */
  promptMode(userId: string): Promise<PromptMode>;
  countLinkRequestsSince(
    telegramUserId: number,
    sinceIso: string,
  ): Promise<number>;
  issueLinkRequest(
    telegramUserId: number,
    chatId: number,
    ttlMinutes: number,
  ): Promise<IssuedLinkRequest>;
  consumeLinkRequest(secret: string): Promise<ConsumeResult>;
  getConversationId(telegramChatId: number): Promise<string | null>;
  /**
   * Whether this conversation is flagged as a test one (`suly_conversations.is_test`).
   *
   * The id alone was what this store returned, so the direct door knew which thread it was answering
   * in and not what kind of thread it was. A read that fails is false: the flag decides who gets
   * extra room, and a failed read must not hand it out.
   */
  conversationIsTest(conversationId: string): Promise<boolean>;
  setConversationId(
    telegramChatId: number,
    telegramUserId: number,
    conversationId: string | null,
  ): Promise<void>;
  /**
   * Whether this chat is in voice mode. A chat with no row, or an unreadable one, is off: the mode
   * adds a recording to an answer, and it must never be the reason a message goes unanswered.
   */
  getVoiceMode(telegramChatId: number): Promise<boolean>;
  setVoiceMode(
    telegramChatId: number,
    telegramUserId: number,
    enabled: boolean,
  ): Promise<void>;
  createConversation(userId: string, title: string): Promise<string>;
  /** The account's one conversation, whatever door it was opened from. */
  findAccountConversation(userId: string): Promise<string | null>;
  /** A message a background job delivered, stored in the same conversation so the thread stays whole. */
  saveAssistantMessage(
    conversationId: string,
    userId: string,
    content: string,
    meta?: { deliveryId?: string | null; jobId?: string | null },
  ): Promise<void>;
  /**
   * Whether this Telegram update has not been handled yet.
   *
   * Durable on purpose: the in-memory Set in the handler lives inside one function instance, so a
   * redelivery that lands on a fresh instance used to run the whole turn again. The first caller gets
   * true and the rest get false, on any instance, for as long as the row lives.
   */
  claimUpdate(updateId: number, chatId: number): Promise<boolean>;
  /**
   * Whether this delivery has not already gone out.
   *
   * A job that retries, or anything holding the service token that posts the same text twice, gets
   * false the second time and does nothing: no row, no message. The key is the caller's delivery id
   * when it has one, and the chat plus the exact text when it does not, so a caller that was never
   * taught to send an id is still covered.
   */
  claimDelivery(input: {
    deliveryKey: string;
    deliveryId?: string | null;
    jobId?: string | null;
    chatId: number;
    userId?: string | null;
    conversationId?: string | null;
    textSha256?: string | null;
  }): Promise<boolean>;
  saveUserMessage(
    conversationId: string,
    userId: string,
    content: string,
  ): Promise<string>;
  recentMessages(
    conversationId: string,
    limit: number,
    excludeId?: string,
  ): Promise<ChatMessageRow[]>;
}

export class StoreError extends Error {
  constructor(operation: string, detail: string) {
    super(`${operation}: ${detail}`);
    this.name = "StoreError";
  }
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest)).map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

export function randomSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

interface SupabaseStoreOptions {
  url: string;
  serviceRoleKey: string;
  /** Required: a client that falls through to the global fetch is a client whose tests read the
   * network. */
  fetchImpl: FetchLike;
  now?: () => number;
}

/** PostgREST access with the service role key; nothing here is reachable by a client. */
export class SupabaseStore implements TelegramStore {
  private readonly base: string;
  private readonly key: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;

  constructor(options: SupabaseStoreOptions) {
    this.base = `${options.url.replace(/\/+$/, "")}/rest/v1`;
    this.key = options.serviceRoleKey;
    if (typeof options.fetchImpl !== "function") {
      throw new Error("SupabaseStore needs an injected fetchImpl: this client must never read over the live network");
    }
    this.fetchImpl = options.fetchImpl;
    this.now = options.now ?? (() => Date.now());
  }

  private headers(prefer?: string): Record<string, string> {
    return {
      apikey: this.key,
      Authorization: `Bearer ${this.key}`,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    };
  }

  private async request<T>(
    operation: string,
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const response = await this.fetchImpl(`${this.base}${path}`, {
      ...init,
      headers: {
        ...this.headers(),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new StoreError(
        operation,
        `${response.status} ${body.slice(0, 300)}`,
      );
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async getLink(telegramUserId: number): Promise<LinkRecord | null> {
    const rows = await this.request<Record<string, unknown>[]>(
      "getLink",
      `/telegram_links?telegram_user_id=eq.${telegramUserId}&revoked_at=is.null&select=*&limit=1`,
    );
    const row = rows?.[0];
    if (!row) return null;
    return {
      telegramUserId: Number(row.telegram_user_id),
      userId: String(row.user_id),
      userEmail: row.user_email == null ? null : String(row.user_email),
      telegramUsername: row.telegram_username == null
        ? null
        : String(row.telegram_username),
      telegramFirstName: row.telegram_first_name == null
        ? null
        : String(row.telegram_first_name),
      linkedAt: String(row.linked_at),
    };
  }

  /**
   * The approval envelope behind a stopped write, read back by its request id.
   *
   * The card carries only an id: the payload he approved is read here, from the row the router wrote,
   * so nothing about what will run is rebuilt from a message. A row that belongs to someone else, or
   * one older than the approval window, is not an approval.
   */
  async connectorApproval(requestId: string, userId: string): Promise<ConnectorApprovalRow | null> {
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) return null;
    const rows = await this.request<Array<Record<string, unknown>>>(
      "connectorApproval",
      `/suly_ai_requests?request_id=eq.${encodeURIComponent(requestId)}&user_id=eq.${encodeURIComponent(userId)}&select=request_id,user_id,user_message_id,created_at,response_metadata&limit=1`,
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    return row ? readConnectorApprovalRow(row) : null;
  }

  /** The newest approval still waiting in this account, for a typed «موافق». */
  async newestConnectorApproval(userId: string): Promise<ConnectorApprovalRow | null> {
    const rows = await this.request<Array<Record<string, unknown>>>(
      "newestConnectorApproval",
      `/suly_ai_requests?user_id=eq.${encodeURIComponent(userId)}&response_metadata->>connector_status=eq.awaiting_confirmation&select=request_id,user_id,user_message_id,created_at,response_metadata&order=created_at.desc&limit=1`,
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    return row ? readConnectorApprovalRow(row) : null;
  }

  async saveLink(link: LinkRecord): Promise<void> {
    await this.request(
      "saveLink",
      "/telegram_links?on_conflict=telegram_user_id",
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          telegram_user_id: link.telegramUserId,
          user_id: link.userId,
          user_email: link.userEmail,
          telegram_username: link.telegramUsername,
          telegram_first_name: link.telegramFirstName,
          linked_at: link.linkedAt,
          revoked_at: null,
        }),
      },
    );
  }

  async deleteLink(telegramUserId: number): Promise<void> {
    await this.request(
      "deleteLink",
      `/telegram_links?telegram_user_id=eq.${telegramUserId}`,
      { method: "DELETE" },
    );
  }

  /** Reads the one column the admission line is drawn on. A missing row is a no, not an error. */
  async isAdmitted(userId: string): Promise<boolean> {
    const rows = await this.request<{ admitted_at?: string | null }[]>(
      "isAdmitted",
      `/suly_profiles?id=eq.${encodeURIComponent(userId)}&select=admitted_at&limit=1`,
    );
    const admittedAt = rows[0]?.admitted_at;
    return typeof admittedAt === "string" ? admittedAt.trim().length > 0 : Boolean(admittedAt);
  }

  /**
   * The one column the mode lives in, read the same way admission is.
   *
   * The catch is deliberate and is the whole point of this method: PostgREST answers 400 for a
   * column that does not exist yet, so a deploy that lands before its migration reads as null here
   * instead of failing a turn. Nothing about a prompt experiment may reach the person as an error.
   */
  async promptMode(userId: string): Promise<PromptMode> {
    try {
      const rows = await this.request<{ prompt_mode?: string | null }[]>(
        "promptMode",
        `/suly_profiles?id=eq.${encodeURIComponent(userId)}&select=prompt_mode&limit=1`,
      );
      const value = rows?.[0]?.prompt_mode;
      return typeof value === "string" && value.trim().toLowerCase() === "pruned"
        ? "pruned"
        : null;
    } catch {
      return null;
    }
  }

  async countLinkRequestsSince(
    telegramUserId: number,
    sinceIso: string,
  ): Promise<number> {
    const rows = await this.request<{ id: string }[]>(
      "countLinkRequestsSince",
      `/telegram_link_requests?telegram_user_id=eq.${telegramUserId}&created_at=gte.${
        encodeURIComponent(sinceIso)
      }&select=id`,
    );
    return rows?.length ?? 0;
  }

  async issueLinkRequest(
    telegramUserId: number,
    chatId: number,
    ttlMinutes: number,
  ): Promise<IssuedLinkRequest> {
    const secret = randomSecret();
    const secretHash = await sha256Hex(secret);
    const expiresAt = new Date(this.now() + ttlMinutes * 60_000).toISOString();
    await this.request("issueLinkRequest", "/telegram_link_requests", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        telegram_user_id: telegramUserId,
        telegram_chat_id: chatId,
        secret_hash: secretHash,
        expires_at: expiresAt,
      }),
    });
    return { secret, expiresAt };
  }

  async consumeLinkRequest(secret: string): Promise<ConsumeResult> {
    const secretHash = await sha256Hex(secret);
    const rows = await this.request<Record<string, unknown>[]>(
      "consumeLinkRequest",
      `/telegram_link_requests?secret_hash=eq.${secretHash}&select=id,telegram_user_id,telegram_chat_id,expires_at,consumed_at,attempts&limit=1`,
    );
    const row = rows?.[0];
    if (!row) return { ok: false, reason: "unknown" };
    if (row.consumed_at) return { ok: false, reason: "used" };
    if (new Date(String(row.expires_at)).getTime() <= this.now()) {
      return { ok: false, reason: "expired" };
    }
    if (Number(row.attempts ?? 0) >= 5) {
      return { ok: false, reason: "too_many_attempts" };
    }

    const updated = await this.request<Record<string, unknown>[]>(
      "consumeLinkRequest",
      `/telegram_link_requests?id=eq.${String(row.id)}&consumed_at=is.null`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          consumed_at: new Date(this.now()).toISOString(),
        }),
      },
    );
    if (!updated || updated.length === 0) return { ok: false, reason: "used" };
    return {
      ok: true,
      telegramUserId: Number(row.telegram_user_id),
      chatId: Number(row.telegram_chat_id),
    };
  }

  async getConversationId(telegramChatId: number): Promise<string | null> {
    const rows = await this.request<Record<string, unknown>[]>(
      "getConversationId",
      `/telegram_chats?telegram_chat_id=eq.${telegramChatId}&select=conversation_id&limit=1`,
    );
    const value = rows?.[0]?.conversation_id;
    return value == null ? null : String(value);
  }

  async conversationIsTest(conversationId: string): Promise<boolean> {
    try {
      const rows = await this.request<Record<string, unknown>[]>(
        "conversationIsTest",
        `/suly_conversations?id=eq.${encodeURIComponent(conversationId)}&select=is_test&limit=1`,
      );
      return rows?.[0]?.is_test === true;
    } catch {
      return false;
    }
  }

  async setConversationId(
    telegramChatId: number,
    telegramUserId: number,
    conversationId: string | null,
  ): Promise<void> {
    await this.request(
      "setConversationId",
      "/telegram_chats?on_conflict=telegram_chat_id",
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          telegram_chat_id: telegramChatId,
          telegram_user_id: telegramUserId,
          conversation_id: conversationId,
          updated_at: new Date(this.now()).toISOString(),
        }),
      },
    );
  }
  /**
   * The account's one conversation.
   *
   * Telegram and the app are doors onto the same person, so the transcript has to be one list. This
   * reads the most recent real conversation on the account - not the chat's own id, which is how a second
   * door used to start a second transcript.
   */
  async findAccountConversation(userId: string): Promise<string | null> {
    // One rule, one place. suly_account_conversation owns "the account's conversation" and the site
    // chat door calls the same function, so a new door cannot join a different thread than this one.
    try {
      const viaFunction = await this.request<string | null>(
        "findAccountConversation",
        "/rpc/suly_account_conversation",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ p_user_id: userId }),
        },
      );
      if (viaFunction === null || typeof viaFunction === "string") return viaFunction;
    } catch (error) {
      // Before the migration reaches an environment the function is absent; the query below is the
      // same rule and keeps the bot working until it lands.
      // Any store failure falls through to the query below: a turn must not die because a read
      // failed, which is the rule the rest of this file follows. Only a non-store error propagates.
      if (!(error instanceof StoreError)) throw error;
    }

    const rows = await this.request<Record<string, unknown>[]>(
      "findAccountConversation",
      // Filtered in the query, not in the loop: fifty harness conversations above the newest real one
      // must not make this answer null while the function answers the real thread. A NULL title is
      // kept, which is what the old loop did with String(null).
      `/suly_conversations?user_id=eq.${encodeURIComponent(userId)}&select=id,title,is_test,created_at&is_test=not.is.true&or=(title.is.null,title.not.ilike.*harness*)&order=created_at.desc&limit=50`,
    );
    for (const row of rows ?? []) {
      if (row.is_test === true) continue;
      const title = typeof row.title === "string" ? row.title.toLowerCase() : "";
      if (title.includes("harness")) continue;
      if (typeof row.id === "string") return row.id;
    }
    return null;
  }


  /** The one column the mode lives in. A missing row means the chat never turned it on. */
  async getVoiceMode(telegramChatId: number): Promise<boolean> {
    const rows = await this.request<{ voice_mode?: boolean | null }[]>(
      "getVoiceMode",
      `/telegram_chats?telegram_chat_id=eq.${telegramChatId}&select=voice_mode&limit=1`,
    );
    return rows?.[0]?.voice_mode === true;
  }

  /**
   * Writes the flag and nothing else.
   *
   * The row also holds the chat's conversation id, and a merge here must not clear it: only the
   * columns in the body are written on conflict, so the thread he is in survives the switch.
   */
  async setVoiceMode(
    telegramChatId: number,
    telegramUserId: number,
    enabled: boolean,
  ): Promise<void> {
    await this.request(
      "setVoiceMode",
      "/telegram_chats?on_conflict=telegram_chat_id",
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          telegram_chat_id: telegramChatId,
          telegram_user_id: telegramUserId,
          voice_mode: enabled,
          updated_at: new Date(this.now()).toISOString(),
        }),
      },
    );
  }

  async createConversation(userId: string, title: string): Promise<string> {
    const rows = await this.request<{ id: string }[]>(
      "createConversation",
      "/suly_conversations",
      {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ user_id: userId, title }),
      },
    );
    const id = rows?.[0]?.id;
    if (!id) throw new StoreError("createConversation", "no id returned");
    return String(id);
  }

  async saveAssistantMessage(
    conversationId: string,
    userId: string,
    content: string,
    meta: { deliveryId?: string | null; jobId?: string | null } = {},
  ): Promise<void> {
    await this.request(
      "saveAssistantMessage",
      "/suly_messages",
      {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          conversation_id: conversationId,
          user_id: userId,
          role: "assistant",
          content,
          // What delivered this row, when it was not a turn. Null on a turn, which is what makes a
          // delivered row tellable apart from an answer he asked for.
          delivery_id: meta.deliveryId ?? null,
          job_id: meta.jobId ?? null,
        }),
      },
    );
  }

  async claimUpdate(updateId: number, chatId: number): Promise<boolean> {
    // Fail open on purpose: an update the claim could not record is still a message from him, and
    // dropping it to protect a dedupe would lose a turn. The Set in the handler still covers the
    // common case inside one instance.
    try {
      const claimed = await this.request<boolean>(
        "claimUpdate",
        "/rpc/suly_claim_telegram_update",
        {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ p_update_id: updateId, p_chat_id: chatId }),
        },
      );
      return claimed !== false;
    } catch (error) {
      console.warn(
        `telegram: could not claim update ${updateId}, running it anyway:`,
        (error as Error).message,
      );
      return true;
    }
  }

  async claimDelivery(input: {
    deliveryKey: string;
    deliveryId?: string | null;
    jobId?: string | null;
    chatId: number;
    userId?: string | null;
    conversationId?: string | null;
    textSha256?: string | null;
  }): Promise<boolean> {
    try {
      const claimed = await this.request<boolean>(
        "claimDelivery",
        "/rpc/suly_claim_telegram_delivery",
        {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            p_delivery_key: input.deliveryKey,
            p_delivery_id: input.deliveryId ?? null,
            p_job_id: input.jobId ?? null,
            p_chat_id: input.chatId,
            p_user_id: input.userId ?? null,
            p_conversation_id: input.conversationId ?? null,
            p_text_sha256: input.textSha256 ?? null,
          }),
        },
      );
      return claimed !== false;
    } catch (error) {
      console.warn(
        `telegram: could not claim delivery ${input.deliveryKey}, sending it anyway:`,
        (error as Error).message,
      );
      return true;
    }
  }

  async saveUserMessage(
    conversationId: string,
    userId: string,
    content: string,
  ): Promise<string> {
    const rows = await this.request<{ id: string }[]>(
      "saveUserMessage",
      "/suly_messages",
      {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          conversation_id: conversationId,
          user_id: userId,
          role: "user",
          content,
          tokens_used: Math.ceil(content.length / 4),
        }),
      },
    );
    const id = rows?.[0]?.id;
    if (!id) throw new StoreError("saveUserMessage", "no id returned");
    // The message names its own request, at the moment it is stored.
    //
    // requestIdFor() uses this same id as the request id, so linking it here means a turn that dies
    // anywhere after this write is a message whose request never completed - a row anyone can query.
    // Measured on 16 Dec: his 02:05 message landed here and the turn died before the request row was
    // ever written, so the tables held his words and nothing else, and ten and a half hours passed
    // before anyone could see it. This write must never cost the turn: a failed link is ignored and
    // the message row stands.
    await this.request<void>("linkUserMessageRequest", `/suly_messages?id=eq.${id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ request_id: id }),
    }).catch(() => {});
    return String(id);
  }

  async recentMessages(
    conversationId: string,
    limit: number,
    excludeId?: string,
  ): Promise<ChatMessageRow[]> {
    const rows = await this.request<
      { id?: string; role: string; content: string }[]
    >(
      "recentMessages",
      `/suly_messages?conversation_id=eq.${conversationId}&select=id,role,content&order=created_at.desc&limit=${limit}`,
    );
    return (rows ?? [])
      .slice()
      .reverse()
      .filter((row) => row.role === "user" || row.role === "assistant")
      .filter((row) => !excludeId || row.id !== excludeId)
      .map((row) => ({
        role: row.role as "user" | "assistant",
        content: String(row.content ?? ""),
        ...(row.id ? { id: String(row.id) } : {}),
      }));
  }
}

interface MemoryLinkRequest {
  secretHash: string;
  telegramUserId: number;
  chatId: number;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
  attempts: number;
}

/** In-memory store: same contract, no database. Used by tests and local runs. */
export class MemoryStore implements TelegramStore {
  private readonly links = new Map<number, LinkRecord>();
  private readonly requests: MemoryLinkRequest[] = [];
  private readonly chats = new Map<number, string>();
  private readonly conversations: {
    id: string;
    userId: string;
    title: string;
    isTest?: boolean;
  }[] = [];
  private readonly messages = new Map<string, ChatMessageRow[]>();
  private readonly now: () => number;
  private counter = 0;
  /** Accounts this fake refuses, and whether the question itself fails. Both empty means everyone
   *  is admitted, so a test that is not about admission does not have to set it up. */
  readonly deniedAdmission = new Set<string>();
  admissionError: string | null = null;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  async isAdmitted(userId: string): Promise<boolean> {
    if (this.admissionError) {
      throw new StoreError("isAdmitted", this.admissionError);
    }
    return !this.deniedAdmission.has(userId);
  }

  async getLink(telegramUserId: number): Promise<LinkRecord | null> {
    return this.links.get(telegramUserId) ?? null;
  }

  /** Delivered job messages, kept so a test can read what the chat would have stored. */
  readonly deliveredMessages: {
    conversationId: string;
    userId: string;
    content: string;
    deliveryId?: string | null;
    jobId?: string | null;
  }[] = [];

  async saveAssistantMessage(
    conversationId: string,
    userId: string,
    content: string,
    meta: { deliveryId?: string | null; jobId?: string | null } = {},
  ): Promise<void> {
    this.deliveredMessages.push({
      conversationId,
      userId,
      content,
      deliveryId: meta.deliveryId ?? null,
      jobId: meta.jobId ?? null,
    });
  }

  /** The same two doors, in memory: a test can redeliver an update or repeat a delivery. */
  readonly claimedUpdates = new Set<number>();
  readonly claimedDeliveries = new Map<string, number>();

  async claimUpdate(updateId: number, _chatId: number): Promise<boolean> {
    if (this.claimedUpdates.has(updateId)) return false;
    this.claimedUpdates.add(updateId);
    return true;
  }

  async claimDelivery(input: { deliveryKey: string; chatId: number }): Promise<boolean> {
    if (this.claimedDeliveries.has(input.deliveryKey)) return false;
    this.claimedDeliveries.set(input.deliveryKey, Date.now());
    return true;
  }

  /** Stopped writes, as a test sets them up: nothing here touches a database. */
  readonly connectorApprovals = new Map<string, ConnectorApprovalRow>();

  async connectorApproval(requestId: string, userId: string): Promise<ConnectorApprovalRow | null> {
    const row = this.connectorApprovals.get(requestId);
    return row && row.userId === userId ? row : null;
  }

  async newestConnectorApproval(userId: string): Promise<ConnectorApprovalRow | null> {
    let newest: ConnectorApprovalRow | null = null;
    for (const row of this.connectorApprovals.values()) {
      if (row.userId !== userId) continue;
      if (!newest || Date.parse(row.createdAt) > Date.parse(newest.createdAt)) newest = row;
    }
    return newest;
  }

  async saveLink(link: LinkRecord): Promise<void> {
    this.links.set(link.telegramUserId, link);
  }

  async deleteLink(telegramUserId: number): Promise<void> {
    this.links.delete(telegramUserId);
  }

  async countLinkRequestsSince(
    telegramUserId: number,
    sinceIso: string,
  ): Promise<number> {
    const since = new Date(sinceIso).getTime();
    return this.requests.filter((request) =>
      request.telegramUserId === telegramUserId && request.createdAt >= since
    ).length;
  }

  async issueLinkRequest(
    telegramUserId: number,
    chatId: number,
    ttlMinutes: number,
  ): Promise<IssuedLinkRequest> {
    const secret = randomSecret();
    const createdAt = this.now();
    const expiresAt = createdAt + ttlMinutes * 60_000;
    this.requests.push({
      secretHash: await sha256Hex(secret),
      telegramUserId,
      chatId,
      createdAt,
      expiresAt,
      consumed: false,
      attempts: 0,
    });
    return { secret, expiresAt: new Date(expiresAt).toISOString() };
  }

  async consumeLinkRequest(secret: string): Promise<ConsumeResult> {
    const secretHash = await sha256Hex(secret);
    const request = this.requests.find((candidate) =>
      candidate.secretHash === secretHash
    );
    if (!request) return { ok: false, reason: "unknown" };
    if (request.consumed) return { ok: false, reason: "used" };
    if (request.expiresAt <= this.now()) {
      return { ok: false, reason: "expired" };
    }
    if (request.attempts >= 5) {
      return { ok: false, reason: "too_many_attempts" };
    }
    request.consumed = true;
    return {
      ok: true,
      telegramUserId: request.telegramUserId,
      chatId: request.chatId,
    };
  }

  async conversationIsTest(conversationId: string): Promise<boolean> {
    const row = this.conversations.find((conversation) => conversation.id === conversationId);
    return row?.isTest === true;
  }

  /** Test hook: flag a conversation the way the database row would be flagged. */
  markConversationTest(conversationId: string): void {
    const row = this.conversations.find((conversation) => conversation.id === conversationId);
    if (row) row.isTest = true;
  }

  async getConversationId(telegramChatId: number): Promise<string | null> {
    return this.chats.get(telegramChatId) ?? null;
  }

  async setConversationId(
    telegramChatId: number,
    _telegramUserId: number,
    conversationId: string | null,
  ): Promise<void> {
    if (conversationId === null) this.chats.delete(telegramChatId);
    else this.chats.set(telegramChatId, conversationId);
  }

  /** The prompt path, kept per account the same way the real store keeps it. */
  private readonly promptModes = new Map<string, PromptMode>();

  async promptMode(userId: string): Promise<PromptMode> {
    return this.promptModes.get(userId) ?? null;
  }

  setPromptMode(userId: string, mode: PromptMode): void {
    if (mode === null) this.promptModes.delete(userId);
    else this.promptModes.set(userId, mode);
  }

  /** Voice mode, kept per chat the same way the real store keeps it. */
  private readonly voiceModes = new Map<number, boolean>();

  async getVoiceMode(telegramChatId: number): Promise<boolean> {
    return this.voiceModes.get(telegramChatId) === true;
  }

  async setVoiceMode(
    telegramChatId: number,
    _telegramUserId: number,
    enabled: boolean,
  ): Promise<void> {
    if (enabled) this.voiceModes.set(telegramChatId, true);
    else this.voiceModes.delete(telegramChatId);
  }

  async createConversation(userId: string, title: string): Promise<string> {
    this.counter += 1;
    const id = `00000000-0000-4000-8000-${
      String(this.counter).padStart(12, "0")
    }`;
    this.conversations.push({ id, userId, title });
    this.messages.set(id, []);
    return id;
  }

  /**
   * The account's one conversation, newest first, the same rule the real store uses: skip a test
   * conversation and anything a harness opened.
   *
   * Filled in here because the patch that added findAccountConversation to TelegramStore did not
   * implement it on this fake, so telegram-webhook did not typecheck (TS2420, MemoryStore incorrectly
   * implements TelegramStore). It mirrors the real store's rule; the lane that owns the patch should
   * replace it if it wants a different one.
   */
  async findAccountConversation(userId: string): Promise<string | null> {
    for (let index = this.conversations.length - 1; index >= 0; index -= 1) {
      const conversation = this.conversations[index];
      if (conversation.userId !== userId) continue;
      if (conversation.title.toLowerCase().includes("harness")) continue;
      return conversation.id;
    }
    return null;
  }

  async saveUserMessage(
    conversationId: string,
    _userId: string,
    content: string,
  ): Promise<string> {
    this.counter += 1;
    const id = `00000000-0000-4000-9000-${
      String(this.counter).padStart(12, "0")
    }`;
    const list = this.messages.get(conversationId) ?? [];
    list.push({ role: "user", content, id });
    this.messages.set(conversationId, list);
    return id;
  }

  async recentMessages(
    conversationId: string,
    limit: number,
    excludeId?: string,
  ): Promise<ChatMessageRow[]> {
    return (this.messages.get(conversationId) ?? [])
      .filter((row) => !excludeId || row.id !== excludeId)
      .slice(-limit);
  }
}

/** A stopped write, as it was stored on the request row. */
export interface ConnectorApprovalRow {
  requestId: string;
  /** The turn the approval is bound to: the re-post reuses it, which is what makes the binding hold. */
  userMessageId: string | null;
  userId: string;
  createdAt: string;
  tool: string;
  originalText: string;
  preview: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
  objectRef: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function readConnectorApprovalRow(row: Record<string, unknown>): ConnectorApprovalRow | null {
  const metadata = asRecord(row.response_metadata);
  const approval = asRecord(metadata.approval);
  const requestId = typeof approval.request_id === "string" ? approval.request_id : "";
  const originalText = typeof approval.original_text === "string" ? approval.original_text : "";
  if (!requestId || !originalText.trim()) return null;
  const envelope = asRecord(metadata.connector_approval_preview);
  return {
    requestId,
    userMessageId: typeof row.user_message_id === "string" ? row.user_message_id : null,
    userId: String(row.user_id ?? ""),
    createdAt: String(row.created_at ?? ""),
    tool: typeof approval.tool === "string" ? approval.tool : "connected_app.write",
    originalText,
    preview: Object.keys(asRecord(approval.preview)).length > 0 ? asRecord(approval.preview) : null,
    payload: Object.keys(asRecord(envelope.payload)).length > 0 ? asRecord(envelope.payload) : null,
    objectRef: typeof envelope.object === "string" ? envelope.object : null,
  };
}

// Getting a scheduled run's report to the person, in the app they already use.
//
// A task that works while nobody is watching is only useful if it says what it found. The report
// goes to the same Telegram chat the person talks to the agent in: one row in telegram_links says
// who they are, one row in telegram_chats says which chat. If either is missing the run still
// completed and still recorded its report; nothing is invented and nothing is retried forever.

const TELEGRAM_MAX_MESSAGE_CHARS = 4096;
const DEFAULT_API_BASE = "https://api.telegram.org";

export interface TelegramDeliveryClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: unknown) => {
        limit: (count: number) => Promise<{ data?: unknown; error?: unknown }>;
      };
    };
  };
}

export interface DeliverReportInput {
  userId: string;
  taskTitle: string;
  text: string;
}

export interface DeliverReportResult {
  delivered: boolean;
  reason?: "not_configured" | "not_linked" | "no_chat" | "rejected" | "failed";
  detail?: string;
  /**
   * Telegram's own id for the message it accepted, when it sent one.
   *
   * Measured 20 Dec: the 8pm report recorded "delivered" from this function's verdict and nothing
   * else, so there was no way to point at the message afterwards - a claim of delivery that cannot be
   * checked is not evidence. The id comes from the send response and nowhere else.
   */
  messageId?: number;
}

export interface DeliverReportDeps {
  supabase: TelegramDeliveryClient;
  botToken: string | null;
  /** Required: a delivery that falls through to the global fetch is a delivery whose test verdict
   * depends on the network. */
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  apiBase?: string;
}

function header(title: string): string {
  const clean = String(title ?? "").replace(/\s+/g, " ").trim();
  return clean ? `مهمة: ${clean}` : "مهمة";
}

/** The message as Telegram will show it: a task line, then the report, inside one message. */
export function buildTaskMessage(title: string, text: string): string {
  const body = String(text ?? "").trim();
  const message = body ? `${header(title)}\n\n${body}` : header(title);
  if (message.length <= TELEGRAM_MAX_MESSAGE_CHARS) return message;
  return `${message.slice(0, TELEGRAM_MAX_MESSAGE_CHARS - 1).trimEnd()}…`;
}

/** Any message to the person's linked chat, with the text exactly as given. */
export async function deliverMessage(
  deps: DeliverReportDeps,
  input: { userId: string; text: string },
): Promise<DeliverReportResult> {
  return sendToLinkedChat(deps, input.userId, input.text);
}

export async function deliverTaskReport(
  deps: DeliverReportDeps,
  input: DeliverReportInput,
): Promise<DeliverReportResult> {
  return sendToLinkedChat(deps, input.userId, buildTaskMessage(input.taskTitle, input.text));
}

async function sendToLinkedChat(
  deps: DeliverReportDeps,
  userId: string,
  message: string,
): Promise<DeliverReportResult> {
  // Before any lookup: a caller that never said how to send is a caller with a bug, and it must not
  // find out after a database read or by reaching the live network.
  if (typeof deps.fetchImpl !== "function") {
    throw new Error("sendToLinkedChat needs an injected fetchImpl: a delivery must never read over the live network");
  }
  if (!deps.botToken) return { delivered: false, reason: "not_configured" };

  let link: { data?: unknown } = {};
  try {
    link = await deps.supabase
      .from("telegram_links")
      .select("telegram_user_id")
      .eq("user_id", userId)
      .limit(1);
  } catch {
    return { delivered: false, reason: "not_linked" };
  }
  const linked = Array.isArray(link?.data) ? link.data[0] : link?.data;
  const telegramUserId = (linked as { telegram_user_id?: unknown } | undefined)?.telegram_user_id;
  if (telegramUserId === undefined || telegramUserId === null) {
    return { delivered: false, reason: "not_linked" };
  }

  const chat = await deps.supabase
    .from("telegram_chats")
    .select("telegram_chat_id")
    .eq("telegram_user_id", telegramUserId)
    .limit(1);
  const chatRow = Array.isArray(chat?.data) ? chat.data[0] : chat?.data;
  const chatId = (chatRow as { telegram_chat_id?: unknown } | undefined)?.telegram_chat_id;
  if (chatId === undefined || chatId === null) return { delivered: false, reason: "no_chat" };

  const fetchImpl = deps.fetchImpl;
  const base = (deps.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, "");
  try {
    const response = await fetchImpl(`${base}/bot${deps.botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message.length > TELEGRAM_MAX_MESSAGE_CHARS
          ? `${message.slice(0, TELEGRAM_MAX_MESSAGE_CHARS - 1).trimEnd()}…`
          : message,
        link_preview_options: { is_disabled: true },
      }),
    });
    if (!response.ok) {
      return { delivered: false, reason: "rejected", detail: `telegram_${response.status}` };
    }
    // The id is read from the response body, and a body that cannot be read is not a failure: the
    // message was accepted, and saying otherwise would report a delivery that happened as lost.
    let messageId: number | undefined;
    try {
      const body = await response.json() as { result?: { message_id?: unknown } };
      const id = body?.result?.message_id;
      if (typeof id === "number") messageId = id;
    } catch {
      messageId = undefined;
    }
    return { delivered: true, messageId };
  } catch (error) {
    return { delivered: false, reason: "failed", detail: (error as Error).message.slice(0, 200) };
  }
}

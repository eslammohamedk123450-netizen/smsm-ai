// The mail watcher's brain, with no network and no database in it.
//
// One Gmail list per account serves every rule that account has, so everything here works on a
// batch of messages: which of them are new for this rule, which of them match it, and the one
// message the person is told. The parts that touch the world (the Gmail call, the Telegram send)
// live in the scheduler; this file is the part that can be tested without either.

export type MailWatchKind = "sender" | "subject" | "label" | "any";
export type MailAction = "tell" | "summarise" | "draft";

export interface MailRule {
  id: string;
  user_id: string;
  name: string;
  watch_kind: MailWatchKind;
  watch_value: string | null;
  action: MailAction;
  state: "active" | "paused";
  cadence_minutes: number;
  cursor_at: string | null;
  seen_ids: string[] | null;
}

export interface MailMessage {
  id: string;
  threadId: string | null;
  subject: string;
  from: string;
  receivedAt: string | null;
  snippet: string;
  labels: string[];
}

/** How many messages one check looks at. A monitor is not an archive reader. */
export const MAIL_BATCH_LIMIT = 25;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

/** The first array of message-shaped objects anywhere in the provider's answer. Composio nests it
 *  differently per tool version, and guessing one shape is how a watcher silently sees nothing. */
function findMessageArray(value: unknown, depth = 0): unknown[] {
  if (depth > 4 || value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    const looksLikeMessages = value.length > 0 && value.every((item) => {
      const row = asRecord(item);
      return text(row.messageId ?? row.message_id ?? row.id) !== "" || text(row.subject) !== "";
    });
    if (looksLikeMessages) return value;
    for (const item of value) {
      const found = findMessageArray(item, depth + 1);
      if (found.length) return found;
    }
    return [];
  }
  for (const key of ["messages", "data", "response_data", "items", "emails"]) {
    const found = findMessageArray((value as Record<string, unknown>)[key], depth + 1);
    if (found.length) return found;
  }
  for (const item of Object.values(value as Record<string, unknown>)) {
    const found = findMessageArray(item, depth + 1);
    if (found.length) return found;
  }
  return [];
}

function labelList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => text(item)).filter(Boolean);
  const single = text(value);
  return single ? [single] : [];
}

/** The batch, read defensively: an unreadable answer is an empty batch, never an invented one. */
export function readMessages(data: unknown): MailMessage[] {
  const rows = findMessageArray(data);
  const messages: MailMessage[] = [];
  for (const row of rows) {
    const item = asRecord(row);
    const id = text(item.messageId ?? item.message_id ?? item.id);
    if (!id) continue;
    const stamp = item.messageTimestamp ?? item.internalDate ?? item.date ?? item.receivedAt;
    let receivedAt: string | null = null;
    if (typeof stamp === "number") receivedAt = new Date(stamp > 1e12 ? stamp : stamp * 1000).toISOString();
    else if (typeof stamp === "string" && stamp.trim()) {
      const asNumber = Number(stamp);
      const parsed = Number.isFinite(asNumber) && asNumber > 1e9
        ? new Date(asNumber > 1e12 ? asNumber : asNumber * 1000)
        : new Date(stamp);
      if (!Number.isNaN(parsed.getTime())) receivedAt = parsed.toISOString();
    }
    messages.push({
      id,
      threadId: text(item.threadId ?? item.thread_id) || null,
      subject: text(item.subject ?? item.Subject),
      from: text(item.sender ?? item.from ?? item.fromAddress ?? item.from_address),
      receivedAt,
      snippet: text(item.preview ?? item.snippet ?? item.body ?? "").slice(0, 500),
      labels: labelList(item.labelIds ?? item.label_ids ?? item.labels),
    });
  }
  return messages.slice(0, MAIL_BATCH_LIMIT);
}

function normalize(value: string): string {
  return String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Does this message belong to this rule? A domain matches any address at it. */
export function ruleMatches(rule: MailRule, message: MailMessage): boolean {
  const value = normalize(rule.watch_value ?? "");
  if (rule.watch_kind === "any") return true;
  if (!value) return false;
  if (rule.watch_kind === "sender") {
    const from = normalize(message.from);
    if (!from) return false;
    const address = from.includes("<") ? from.slice(from.indexOf("<") + 1).replace(">", "").trim() : from;
    const bare = value.startsWith("@") ? value.slice(1) : value;
    return address === bare || address.endsWith(`@${bare}`) || address.includes(value);
  }
  if (rule.watch_kind === "subject") return normalize(message.subject).includes(value);
  if (rule.watch_kind === "label") {
    return message.labels.some((label) => normalize(label) === value || normalize(label).includes(value));
  }
  return false;
}

/** The messages this rule has not acted on yet: newer than its cursor, and not in its seen list. */
export function newForRule(rule: MailRule, messages: MailMessage[]): MailMessage[] {
  const seen = new Set((rule.seen_ids ?? []).map((id) => String(id)));
  const cursor = rule.cursor_at ? Date.parse(rule.cursor_at) : Number.NaN;
  return messages.filter((message) => {
    if (seen.has(message.id)) return false;
    if (!Number.isNaN(cursor) && message.receivedAt) {
      const at = Date.parse(message.receivedAt);
      if (Number.isFinite(at) && at < cursor) return false;
    }
    return true;
  });
}

/** The cursor the next check starts from: the newest message this batch actually carried. */
export function cursorOf(messages: MailMessage[]): string | null {
  let newest = 0;
  for (const message of messages) {
    if (!message.receivedAt) continue;
    const at = Date.parse(message.receivedAt);
    if (Number.isFinite(at) && at > newest) newest = at;
  }
  return newest ? new Date(newest).toISOString() : null;
}

export function seenIdsOf(messages: MailMessage[], limit = 40): string[] {
  return messages.slice(-limit).map((message) => message.id);
}

export function watchWord(rule: MailRule): string {
  const value = (rule.watch_value ?? "").trim();
  if (rule.watch_kind === "any") return "أي إيميل جديد";
  if (rule.watch_kind === "sender") return `أي إيميل من ${value}`;
  if (rule.watch_kind === "subject") return `أي إيميل فيه «${value}» في الموضوع`;
  if (rule.watch_kind === "label") return `أي إيميل عليه تصنيف «${value}»`;
  return value;
}

export function actionWord(rule: MailRule): string {
  if (rule.action === "summarise") return "ألخّصه";
  if (rule.action === "draft") return "أجهّز رد";
  return "أقولك";
}

function senderLine(from: string): string {
  const clean = from.replace(/<([^>]+)>/, " ($1)").trim();
  return clean || "مرسل مش معروف";
}

/** The message he gets when a rule matches. Names what arrived, why it matched, and the next step;
 *  it never says an action was taken, because none was. */
export function buildAlertText(input: {
  rule: MailRule;
  message: MailMessage;
  body?: string | null;
  capNote?: string | null;
}): string {
  const { rule, message } = input;
  const lines = [
    `وصل إيميل من ${senderLine(message.from)}.`,
    message.subject ? `الموضوع: ${message.subject}` : "",
    message.receivedAt ? `وصل: ${new Date(message.receivedAt).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Cairo" })}` : "",
    `المطابقة: ${watchWord(rule)}.`,
  ].filter(Boolean);

  const body = (input.body ?? "").trim();
  if (body) lines.push("", body);
  else if (message.snippet) lines.push("", message.snippet);

  if (rule.action === "draft") {
    lines.push("", "لو عايز أحفظ ده كمسودة في بريدك، قول «احفظها». مش هبعت حاجة من غير كلمتك.");
  } else if (rule.action === "summarise") {
    lines.push("", "تحب أرد عليه أو أجهّز مسودة؟");
  } else {
    lines.push("", "تحب ألخّصه أو أجهّز رد؟");
  }
  if (input.capNote) lines.push("", input.capNote);
  return lines.join("\n");
}

/** What he is told when a check could not run: plain words, once, and that it stopped. */
export function buildPauseText(input: {
  rule: MailRule;
  status: "failed" | "no_connection";
  note?: string | null;
}): string {
  const why = input.status === "no_connection"
    ? "بريدك مش موصول بيا دلوقتي، فمش قادر أشوف الجديد."
    : `حاولت أقرأ بريدك وما قدرتش${input.note ? ` (${input.note.slice(0, 120)})` : ""}.`;
  return [
    `وقفت مراقبة «${input.rule.name}».`,
    why,
    "أول ما الوصل يرجع، شغّلها تاني وأنا أكمل من مكاني — مش هضيع الرسايل اللي فاتت.",
  ].join("\n");
}

/** The Gmail query for one account's batch: everything since the oldest cursor it holds. */
export function gmailQueryFor(cursorEpochSeconds: number | null): string {
  if (!cursorEpochSeconds || !Number.isFinite(cursorEpochSeconds)) return "in:inbox newer_than:1d";
  return `in:inbox after:${Math.floor(cursorEpochSeconds)}`;
}

/** The shape of the provider's answer, with no content in it: the key paths it actually used.
 *
 *  This exists because three shape tests are not the same as one real answer. When the first real
 *  mail arrives, this is what tells us whether the reader was looking at the right place, without
 *  copying anyone's message into a log or a row. */
export function shapeOf(value: unknown, limit = 24): string[] {
  const paths: string[] = [];
  const walk = (node: unknown, path: string, depth: number) => {
    if (paths.length >= limit || depth > 6) return;
    if (Array.isArray(node)) {
      if (node.length === 0) {
        paths.push(`${path}[]`);
        return;
      }
      paths.push(`${path}[${node.length}]`);
      walk(node[0], `${path}[0]`, depth + 1);
      return;
    }
    if (node && typeof node === "object") {
      for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
        if (paths.length >= limit) return;
        walk(child, path ? `${path}.${key}` : key, depth + 1);
      }
      return;
    }
    paths.push(`${path}:${node === null ? "null" : typeof node}`);
  };
  walk(value, "", 0);
  return paths;
}

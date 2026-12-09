/**
 * The approval card for a stopped write.
 *
 * The server stops an agent write before it runs and returns the exact payload
 * it was about to send, bound to the request id and the user text of that run.
 * This module turns that payload into the rows the card shows. Nothing here
 * composes or guesses content: every row comes from the server's own preview,
 * and a field the server did not send is simply absent.
 */

export type ApprovalField = { key: string; label: string; value: string };

export type ServerApproval = {
  tool: string;
  toolLabel: string;
  requestId: string;
  originalText: string;
  fields: ApprovalField[];
  /** True when the server sent the recipient or body it would actually send. */
  hasComposedMessage: boolean;
  /** The parts of a composed message the server did not send, named so the card can say what is missing. */
  missingFields: string[];
  /** The server's preview exactly as it arrived. Approving sends this back unchanged. */
  preview: Record<string, unknown>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_VALUE = 2_000;
const MAX_EXTRA_FIELDS = 12;

const KNOWN_FIELDS: Array<{ keys: string[]; label: string; composed?: boolean }> = [
  { keys: ["to", "recipient", "recipients", "to_emails", "to_email", "recipient_email"], label: "recipient", composed: true },
  { keys: ["cc", "bcc"], label: "cc" },
  { keys: ["subject"], label: "subject", composed: true },
  { keys: ["body", "body_text", "message", "text", "content", "html"], label: "body", composed: true },
  { keys: ["summary", "title", "event_title"], label: "title" },
  { keys: ["start", "start_time", "start_datetime", "startTime"], label: "start" },
  { keys: ["end", "end_time", "end_datetime", "endTime"], label: "end" },
  { keys: ["attendees", "participants", "invitees"], label: "attendees" },
  { keys: ["location", "venue"], label: "location" },
  { keys: ["description", "notes", "details"], label: "description" },
  { keys: ["query", "q", "search_query"], label: "query" },
  { keys: ["toolkit", "toolkit_slug", "app"], label: "toolkit" },
  { keys: ["action", "tool_slug", "operation"], label: "action" },
  { keys: ["channel", "target", "path", "file_name", "filename", "url"], label: "target" },
];

function renderValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  let text: string;
  if (typeof value === "string") text = value.trim();
  else if (typeof value === "number" || typeof value === "boolean") text = String(value);
  else if (Array.isArray(value)) {
    const parts = value.map((item) => renderValue(item)).filter((item): item is string => Boolean(item));
    text = parts.join(", ");
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      return null;
    }
  }
  if (!text) return null;
  return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE)}…` : text;
}

function humanizeTool(tool: string): string {
  const name = tool.toLowerCase();
  if (name.includes("gmail")) return "Gmail";
  if (name.includes("calendar")) return "Google Calendar";
  if (name.includes("drive")) return "Google Drive";
  if (name.includes("github")) return "GitHub";
  if (name.includes("slack")) return "Slack";
  const tail = tool.split(/[._/]/).filter(Boolean).pop() ?? tool;
  return tail.replace(/_/g, " ");
}

const COMPOSED_PARTS = ["recipient", "subject", "body"] as const;

export function buildApprovalFields(preview: unknown): { fields: ApprovalField[]; hasComposedMessage: boolean; missingFields: string[] } {
  if (!preview || typeof preview !== "object" || Array.isArray(preview)) {
    return { fields: [], hasComposedMessage: false, missingFields: [...COMPOSED_PARTS] };
  }
  const source = preview as Record<string, unknown>;
  const used = new Set<string>();
  const fields: ApprovalField[] = [];
  let hasRecipient = false;
  let hasBody = false;

  for (const known of KNOWN_FIELDS) {
    for (const key of known.keys) {
      if (!(key in source) || used.has(key)) continue;
      const value = renderValue(source[key]);
      used.add(key);
      if (!value) continue;
      fields.push({ key, label: known.label, value });
      if (known.composed && known.label === "recipient") hasRecipient = true;
      if (known.composed && known.label === "body") hasBody = true;
      break;
    }
  }

  // Anything else the server sent stays visible instead of being dropped.
  let extra = 0;
  for (const [key, value] of Object.entries(source)) {
    if (used.has(key) || extra >= MAX_EXTRA_FIELDS) continue;
    const rendered = renderValue(value);
    if (!rendered) continue;
    fields.push({ key, label: key.replace(/_/g, " "), value: rendered });
    extra += 1;
  }

  const present = new Set(fields.map((field) => field.label));
  const missingFields = COMPOSED_PARTS.filter((part) => !present.has(part));
  return { fields, hasComposedMessage: hasRecipient || hasBody, missingFields };
}

export function readServerApproval(info: unknown): ServerApproval | null {
  if (!info || typeof info !== "object") return null;
  const approval = (info as Record<string, unknown>).approval;
  if (!approval || typeof approval !== "object" || Array.isArray(approval)) return null;
  const record = approval as Record<string, unknown>;
  const requestId = typeof record.request_id === "string" ? record.request_id.trim() : "";
  const originalText = typeof record.original_text === "string" ? record.original_text.trim() : "";
  if (!UUID_PATTERN.test(requestId) || !originalText) return null;
  const tool = typeof record.tool === "string" && record.tool.trim() ? record.tool.trim() : "connector_write";
  const { fields, hasComposedMessage, missingFields } = buildApprovalFields(record.preview);
  return {
    tool,
    toolLabel: humanizeTool(tool),
    requestId,
    originalText,
    fields,
    hasComposedMessage,
    missingFields,
    preview: (record.preview && typeof record.preview === "object" && !Array.isArray(record.preview))
      ? record.preview as Record<string, unknown>
      : {},
  };
}

/**
 * A destructive action needs a second, separate yes that names the object back.
 * These helpers read that object out of the server's own preview: the client
 * never invents what is about to be deleted, merged or unshared.
 */
export type DestructiveKind = "message" | "file" | "permissions" | "merge";

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return null;
}

export function destructiveKind(preview: Record<string, unknown>): DestructiveKind | null {
  const messageId = text(preview.message_id);
  if (messageId && !text(preview.to) && !text(preview.body)) return "message";
  const pullNumber = text(preview.pull_number);
  if (pullNumber) return "merge";
  const role = text(preview.role);
  if (text(preview.file_id) && role === "remove") return "permissions";
  if (text(preview.file_id) && !text(preview.email) && !role) return "file";
  return null;
}

/**
 * The object string the server binds both yeses to.
 *
 * The server builds it, from the same function the gate compares against, and
 * the client echoes it back verbatim. The construction below only runs when a
 * preview carries no object field, so the two sides can never disagree about
 * what the user confirmed.
 */
const SERVER_OBJECT_KEYS = ["object", "approval_object", "object_label"] as const;
const SERVER_DISPLAY_KEYS = ["object_display", "objectDisplay"] as const;

/** The sentence form the server sends, when it sends one. */
export function serverObjectDisplay(preview: Record<string, unknown>): string {
  for (const key of SERVER_DISPLAY_KEYS) {
    const value = preview[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function serverApprovalObject(preview: Record<string, unknown>): string {
  for (const key of SERVER_OBJECT_KEYS) {
    const value = preview[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function approvalObject(preview: Record<string, unknown>): string {
  const fromServer = serverApprovalObject(preview);
  if (fromServer) return fromServer;
  const kind = destructiveKind(preview);
  if (kind === "message") {
    const subject = text(preview.subject);
    return `message ${text(preview.message_id)}${subject ? ` "${subject}"` : ""}`;
  }
  if (kind === "file") {
    const name = text(preview.name);
    return `file ${text(preview.file_id)}${name ? ` "${name}"` : ""}`;
  }
  if (kind === "permissions") {
    return `permissions ${text(preview.file_id)} for ${text(preview.email)}`;
  }
  if (kind === "merge") {
    return `pull request ${text(preview.repo)}#${text(preview.pull_number)}`;
  }
  return "";
}

/**
 * The one plain question that names the object back.
 *
 * The sentence uses the server's display form when it sends one, because that
 * is written the way a person would say it; the binding string is only a
 * fallback and is never what the question should read like.
 */
export function confirmSentence(preview: Record<string, unknown>, isArabic: boolean): string {
  const kind = destructiveKind(preview);
  if (!kind) return "";
  const object = serverObjectDisplay(preview) || approvalObject(preview);
  if (isArabic) {
    if (kind === "message") return `متأكد إنك عايزني أمسح ${object}؟ الإجراء ده مش ممكن يترجع.`;
    if (kind === "file") return `متأكد إنك عايزني أمسح ${object}؟ الإجراء ده مش ممكن يترجع.`;
    if (kind === "permissions") return `متأكد إنك عايزني أشيل صلاحية الوصول لـ ${object}؟`;
    return `متأكد إنك عايز تدمج ${object}؟`;
  }
  if (kind === "message") return `Delete ${object}? This cannot be undone.`;
  if (kind === "file") return `Delete ${object}? This cannot be undone.`;
  if (kind === "permissions") return `Remove access for ${object}?`;
  return `Merge ${object}?`;
}

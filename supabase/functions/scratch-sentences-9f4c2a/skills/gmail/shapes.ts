// Reads what the mailbox tools actually return, instead of what a field name suggests.
//
// Two shapes come back from the same tools:
//   - format "full" returns Gmail's own message resource: headers in payload.headers, bodies
//     base64url in payload.parts[*].body.data, and an attachment as a part carrying a filename and
//     body.attachmentId. Composio's toolkit docs say a lightweight read may omit attachmentList
//     entirely, and its download tool takes the attachmentId from that part.
//   - the lighter formats carry convenience fields instead: attachmentList, messageText, sender,
//     subject, messageTimestamp.
// Every reader here accepts both, and says "I could not read this" rather than turning an
// unreadable answer into a confident "there is nothing".

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");

/** A tool result sometimes arrives as a JSON string. Parse it once, and keep the original if it will not parse. */
export function parsed(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text.startsWith("{") && !text.startsWith("[")) return value;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  const v = parsed(value);
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Gmail encodes bodies base64url, with padding dropped. */
export function decodeBase64Url(text: string): string {
  const body = text.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  if (!body) return "";
  const padded = body + "=".repeat((4 - (body.length % 4)) % 4);
  try {
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return "";
  }
}

function headerMap(payload: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const headers = payload.headers;
  if (Array.isArray(headers)) {
    for (const item of headers) {
      const h = asRecord(item);
      const name = str(h.name ?? h.Name).toLowerCase();
      if (name) out[name] = str(h.value ?? h.Value);
    }
  } else {
    for (const [key, value] of Object.entries(asRecord(headers))) out[key.toLowerCase()] = str(value);
  }
  return out;
}

/** Every part in the MIME tree, the payload itself first, then children and their children. */
function parts(payload: unknown): Record<string, unknown>[] {
  const root = asRecord(payload);
  if (Object.keys(root).length === 0) return [];
  const children = Array.isArray(root.parts) ? root.parts.map(asRecord) : [];
  return [root, ...children.flatMap((child) => parts(child))];
}

const sizeOf = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export interface Attachment {
  name: string;
  mime: string;
  size: number | null;
  id: string;
}

/** The attachments of one message, and whether the message came back in a form we could read. */
export function collectAttachments(value: unknown): { list: Attachment[]; readable: boolean } {
  const data = asRecord(value);
  const found: Attachment[] = [];
  const add = (name: unknown, mime: unknown, size: unknown, id: unknown) => {
    const attachment: Attachment = {
      name: str(name),
      mime: str(mime) || "unknown",
      size: sizeOf(size),
      id: str(id),
    };
    if (attachment.id && !found.some((x) => x.id === attachment.id)) found.push(attachment);
  };

  let readable = false;
  const flat = data.attachmentList;
  if (Array.isArray(flat)) {
    readable = true;
    for (const item of flat) {
      const a = asRecord(item);
      const body = asRecord(a.body);
      add(a.filename ?? a.fileName ?? a.name, a.mimeType ?? a.mime_type ?? a.mimetype, a.size ?? body.size, a.attachmentId ?? a.attachment_id ?? body.attachmentId);
    }
  }

  const payload = asRecord(data.payload);
  if (Object.keys(payload).length > 0) readable = true;
  for (const part of parts(payload)) {
    const body = asRecord(part.body);
    const id = str(body.attachmentId ?? body.attachment_id ?? part.attachmentId ?? part.attachment_id);
    if (!id) continue;
    add(part.filename ?? part.fileName, part.mimeType ?? part.mime_type, body.size ?? part.size, id);
  }

  return { list: found, readable };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (whole, name: string) => ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface MessageText {
  subject: string;
  from: string;
  date: string;
  text: string;
}

/** The headers and the plain text of one message, from the MIME tree or the flattened fields. */
export function readMessage(value: unknown): MessageText {
  const data = asRecord(value);
  const payload = asRecord(data.payload);
  const headers = headerMap(payload);

  let plain = "";
  let html = "";
  for (const part of parts(payload)) {
    const body = asRecord(part.body);
    const encoded = str(body.data);
    if (!encoded) continue;
    const mime = str(part.mimeType ?? part.mime_type).toLowerCase();
    if (mime === "text/plain" && !plain) plain = decodeBase64Url(encoded);
    else if (mime === "text/html" && !html) html = decodeBase64Url(encoded);
  }

  const flat = str(data.messageText ?? data.body ?? data.text ?? data.snippet);
  const text = (plain || htmlToText(html) || flat).trim();

  const internalDate = sizeOf(data.internalDate);
  const date = headers.date || str(data.messageTimestamp) || (internalDate !== null ? new Date(internalDate).toISOString() : "");
  return {
    subject: str(data.subject) || headers.subject || "",
    from: str(data.sender) || str(data.from) || headers.from || "",
    date,
    text,
  };
}

export interface Label {
  name: string;
  id: string;
  type: string;
}

/** Every label with its id, and whether a list came back at all. */
export function collectLabels(value: unknown): { list: Label[]; readable: boolean } {
  const root = parsed(value);
  const data = asRecord(root);
  const inner = asRecord(data.data);
  const candidates: unknown[] = [root, data.labels, data.labelList, data.label_list, data.items, inner.labels, inner.labelList, inner.label_list];
  let readable = false;
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    readable = true;
    const list = candidate
      .map((item) => {
        const l = asRecord(item);
        return {
          name: str(l.name ?? l.labelName ?? l.label_name),
          id: str(l.id ?? l.labelId ?? l.label_id),
          type: str(l.type ?? l.labelType ?? l.label_type),
        };
      })
      .filter((l) => l.id || l.name);
    if (list.length) return { list, readable: true };
  }
  return { list: [], readable };
}

/** The id of a draft that was just saved, whichever field it arrived in. */
export function draftId(value: unknown): string {
  const data = asRecord(value);
  const draft = asRecord(data.draft);
  const response = asRecord(data.response_data ?? data.responseData);
  return str(data.draft_id ?? data.draftId ?? draft.id ?? draft.draft_id ?? response.draft_id ?? data.id);
}

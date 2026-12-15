export type ModelCapability =
  | "chat"
  | "read"
  | "write"
  | "vision"
  | "audio"
  | "convert"
  | "tools"
  | "pdf"
  | "word"
  | "video"
  | "gmail"
  | "google_drive"
  | "google_calendar"
  | "github";

export interface ModelCapabilities {
  chat: boolean;
  read: boolean;
  write: boolean;
  vision: boolean;
  audio: boolean;
  convert: boolean;
  tools: boolean;
  pdf: boolean;
  word: boolean;
  video: boolean;
  gmail: boolean;
  google_drive: boolean;
  google_calendar: boolean;
  github: boolean;
}

const DEFAULT_CAPABILITIES: ModelCapabilities = {
  chat: true,
  read: true,
  write: false,
  vision: false,
  audio: false,
  convert: false,
  tools: false,
  pdf: false,
  word: false,
  video: false,
  gmail: false,
  google_drive: false,
  google_calendar: false,
  github: false,
};

export function parseModelCapabilities(value: unknown): ModelCapabilities {
  let parsed: Record<string, unknown> = {};
  if (typeof value === "string") {
    try {
      const candidate = JSON.parse(value);
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch {
      return { ...DEFAULT_CAPABILITIES };
    }
  } else if (value && typeof value === "object" && !Array.isArray(value)) {
    parsed = value as Record<string, unknown>;
  }
  return {
    chat: parsed.chat !== false,
    read: parsed.read !== false,
    write: parsed.write === true,
    vision: parsed.vision === true,
    audio: parsed.audio === true,
    convert: parsed.convert === true,
    tools: parsed.tools === true,
    pdf: parsed.pdf === true,
    word: parsed.word === true,
    video: parsed.video === true,
    gmail: parsed.gmail === true,
    google_drive: parsed.google_drive === true,
    google_calendar: parsed.google_calendar === true,
    github: parsed.github === true,
  };
}

export function supportsModelCapabilities(
  value: unknown,
  required: readonly ModelCapability[]
): boolean {
  const capabilities = parseModelCapabilities(value);
  return required.every((capability) => capabilities[capability]);
}

/**
 * Whether any model actually declares a capability. A capability no model declares must never be
 * added to a request's required list: it would filter every candidate out and take the whole
 * request down, so callers use this to fall back to what the models can already do.
 */
export function capabilityDeclaredByAnyModel(values: readonly unknown[], capability: ModelCapability): boolean {
  return values.some((value) => parseModelCapabilities(value)[capability] === true);
}

export function capabilityForMime(mimeType: string, filename = ""): ModelCapability | null {
  const mime = mimeType.toLowerCase().split(";")[0].trim();
  const extension = filename.toLowerCase().split("?")[0].split(".").pop() ?? "";
  if (
    mime.startsWith("image/") ||
    ["jpg", "jpeg", "png", "webp", "gif", "avif", "heic", "heif"].includes(extension)
  ) {
    return "vision";
  }
  if (
    mime.startsWith("audio/") ||
    ["mp3", "wav", "m4a", "ogg", "webm", "flac", "aac"].includes(extension)
  ) {
    return "audio";
  }
  if (mime.startsWith("video/") || ["mp4", "mov", "webm", "m4v"].includes(extension)) {
    return "video";
  }
  if (mime === "application/pdf" || extension === "pdf") return "pdf";
  if (
    mime.includes("wordprocessingml") ||
    mime === "application/msword" ||
    ["docx", "doc"].includes(extension)
  ) {
    return "word";
  }
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    ["txt", "md", "csv", "json"].includes(extension)
  ) {
    return "chat";
  }
  return null;
}

/**
 * What a turn with attachments actually needs from the model.
 *
 * Only media the router hands to the model as media counts. A PDF, a Word file or a text file is
 * converted to text at intake (extractPdfText / extractDocxText) and appended to the user message,
 * so the model reads it as text and needs nothing beyond chat. Asking for 'pdf' on a model that
 * will never receive a PDF emptied the eligible set on 15 Dec: a turn carrying a PDF returned
 * no_eligible_model while the same sentence without the file answered normally on the same build.
 *
 * The pool's own data explains the rest: automatic placement asserts `capabilities: { chat: true }`
 * and nothing else ("the probe proves the model answers, nothing else"), and sync-models only ever
 * touches `chat`, so no model in the free pool declares pdf, word, vision or video. A requirement
 * for a capability nothing declares is a requirement nothing can meet.
 */
export function modelCapabilitiesForAttachments(
  attachments: readonly { capability: ModelCapability }[],
): ModelCapability[] {
  return [...new Set(
    attachments
      .map((attachment) => attachment.capability)
      .filter((capability) => capability === "vision" || capability === "video"),
  )];
}

/**
 * A media type the router accepts at intake but cannot deliver to any model.
 *
 * Audio is the one: it is recognised by capabilityForMime, but the model never receives it. Since
 * 15 Dec intake transcribes a recording and appends the transcript to the message, so no model has
 * to declare an audio capability - the same shape as a PDF. This helper stays as the statement of
 * that fact: audio is never a capability a model is required to have.
 */
export function isUndeliverableAttachment(capability: ModelCapability): boolean {
  return capability === "audio";
}

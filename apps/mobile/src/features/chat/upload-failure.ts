// The banner for an attachment that did not upload.
//
// The upload throws the gateway's own error, and the banner used to show that text verbatim: an
// English message from a service, naming machinery the person cannot act on, in an app that speaks
// Egyptian Arabic. What he needs is which file failed and why in plain words, so this maps the error
// to one of a few reasons and never passes the original message through.

export type UploadFailureReason =
  | "too_large"
  | "empty"
  | "signed_out"
  | "permission"
  | "unreadable"
  | "network"
  | "not_saved"
  | "unknown";

const CODE_REASONS: Record<string, UploadFailureReason> = {
  too_large: "too_large",
  empty: "empty",
  unauthenticated: "signed_out",
  permission: "permission",
  read_failed: "unreadable",
  sign_failed: "network",
  upload_failed: "network",
  register_failed: "not_saved",
  delivery_failed: "not_saved",
};

/** Why the upload failed, from the error's own code first and its words second, never from a guess. */
export function uploadFailureReason(cause: unknown): UploadFailureReason {
  const code = cause && typeof cause === "object" && typeof (cause as { code?: unknown }).code === "string"
    ? String((cause as { code: string }).code)
    : "";
  if (CODE_REASONS[code]) return CODE_REASONS[code];
  const message = (cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "").toLowerCase();
  if (/too large|payload|size|413|entity too big/.test(message)) return "too_large";
  if (/network|fetch|offline|timeout|timed out|connection|econn|socket/.test(message)) return "network";
  if (/unauthor|401|jwt|token|session/.test(message)) return "signed_out";
  if (/permission|not allowed|denied|forbidden|403/.test(message)) return "permission";
  if (/unreadable|could not read|read failed|decode|invalid file/.test(message)) return "unreadable";
  return "unknown";
}

const REASONS: Record<UploadFailureReason, { ar: [string, string]; en: [string, string] }> = {
  too_large: {
    ar: ["حجمه أكبر من المسموح", "جرّب ملف أصغر."],
    en: ["it is bigger than what is allowed", "Try a smaller file."],
  },
  empty: {
    ar: ["الملف فاضي أو مش مقروء", "جرّب ملف تاني."],
    en: ["the file is empty or could not be read", "Try another file."],
  },
  signed_out: {
    ar: ["محتاج تسجّل دخول تاني", "سجّل دخول وجرّب من جديد."],
    en: ["the session ended", "Sign in again and retry."],
  },
  permission: {
    ar: ["مش مسموح للتطبيق يفتح الملفات على الجهاز", "فعّل الصلاحية من إعدادات الجهاز وجرّب تاني."],
    en: ["the app is not allowed to open files on this device", "Allow access in the device settings and retry."],
  },
  unreadable: {
    ar: ["مش قادر أقراه من المتصفح", "جرّب تختاره من مكان تاني، أو حوّله وجرّب تاني."],
    en: ["the browser could not read it", "Pick it from another place, or convert it and retry."],
  },
  network: {
    ar: ["الرفع ما كمّلش والنت قطع في نصه", "جرّب تاني كمان شوية."],
    en: ["the upload did not finish because the connection dropped", "Try again in a moment."],
  },
  not_saved: {
    ar: ["اترفع بس ما اتسجلش في مكتبتك", "جرّب ترفعه تاني."],
    en: ["it uploaded but was not saved to your library", "Try uploading it again."],
  },
  unknown: {
    ar: ["حصلت مشكلة وأنا برفعه", "جرّب تاني كمان شوية."],
    en: ["something went wrong while uploading it", "Try again in a moment."],
  },
};

/**
 * One sentence naming the file and the reason in plain words. The file's own name is the only thing
 * taken from the outside, and it is quoted, so nothing in it can read as part of the sentence.
 */
export function attachmentUploadFailedNotice(fileName: string | null | undefined, cause: unknown, isArabic = true): string {
  const name = String(fileName ?? "").trim();
  const reason = uploadFailureReason(cause);
  if (isArabic) {
    const [why, next] = REASONS[reason].ar;
    const subject = name ? `«${name}»` : "الملف";
    return `مش قادر أرفع ${subject}: ${why}. ${next}`;
  }
  const [why, next] = REASONS[reason].en;
  const subject = name ? `"${name}"` : "the file";
  return `I could not upload ${subject}: ${why}. ${next}`;
}

/** The upload failed, and this sentence is the only text the person gets about it. */
export class AttachmentUploadError extends Error {
  readonly original: unknown;
  constructor(message: string, original?: unknown) {
    super(message);
    this.name = "AttachmentUploadError";
    this.original = original;
  }
}

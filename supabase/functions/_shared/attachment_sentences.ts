// The words for a turn carrying a medium the pool cannot read.
//
// A missing capability is not a temporary fault, and the sentence a person reads must not suggest
// that trying again will fix it. The generic no_eligible_model sentence says «جرّب تاني بعد شوية»,
// which is true when a model is briefly down and a lie when no model can read an image at all.
//
// The copy is his, in her register. A medium with no sentence of its own falls back to the generic
// one rather than borrowing another medium's words: telling someone their video is an image they
// should send as text would be worse than the generic sentence.
import type { ModelCapability } from "./model_capabilities.ts";

export const ATTACHMENT_SENTENCES = {
  /** Images: the pool has no vision model, so this will not change by trying again. */
  vision: "مش قادر أقرأ الصور دلوقتي. ابعتلي النص، أو الصورة بصيغة تانية.",
  /** Audio files in chat: not transcribed on this path yet. */
  audio: "مش قادر أسمع الرسايل الصوتية دلوقتي.",
} as const;

/**
 * The sentence for a turn whose only unmet requirement is one medium.
 *
 * Null when anything else is also unmet: then the attachment is not the cause, and the caller's
 * generic sentence is the honest one. `chat` is ignored because every model declares it.
 */
export function attachmentSentenceForMissingCapabilities(
  required: readonly ModelCapability[],
): string | null {
  const beyondChat = required.filter((capability) => capability !== "chat");
  if (beyondChat.length !== 1) return null;
  if (beyondChat[0] === "vision") return ATTACHMENT_SENTENCES.vision;
  return null;
}

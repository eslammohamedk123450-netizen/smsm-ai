// The transcription marker, defined once, at the boundary where a recording becomes text.
//
// It exists so the reply can tell a recording from typing, and it must never become part of a stored
// fact: measured in his account on 16 Dec, a voice note was stored with the marker in front and the
// row was read back to her as part of something he had said. The definition lives here rather than in
// the memory writer so there is one string, in the place that creates it, and no second copy to drift.

export const TRANSCRIPTION_PREFIX = "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص]";

/** The words he actually said, with the marker taken off. */
export function transcriptOnly(text: string): string {
  const value = String(text ?? "");
  if (!value.startsWith(TRANSCRIPTION_PREFIX)) return value.trim();
  return value.slice(TRANSCRIPTION_PREFIX.length).replace(/^\s*\n?\s*/, "").trim();
}

/** True when this message arrived as a recording, which is a fact about the message, not about him. */
export function cameAsRecording(text: string): boolean {
  return String(text ?? "").startsWith(TRANSCRIPTION_PREFIX);
}

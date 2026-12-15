// supabase/functions/_shared/voice_marker.ts
//
// The line we put in front of a transcription, and the reason it must not reach a classifier.
//
// On 13 Dec 01:03 he sent a voice note: «مساء الخير لخصيلي اخر خمس ايميل التي اتبعتتلي على الجيميل».
// With our marker in front of it — «[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص]» — the connector
// classifier read «رسالة … إلى» and called it a request to SEND mail. The read tool was never offered,
// nothing ran, and he got «ما نفّذتش الطلب ده» after 35 seconds. Without the marker the same sentence is
// a gmail read.
//
// The marker is ours: he never typed it, so no classifier may read it.

/** The marker the webhook puts in front of a transcript. Kept in step with telegram-webhook/voice_in.ts. */
export const VOICE_MARKER_PATTERN = /^\s*\[رسالة\s+صوتية[^\]]*\]\s*/u;

/**
 * The token that says the words were not trusted.
 *
 * Kept in step with telegram-webhook/voice_in.ts. When a recording comes through as noise the
 * transcript is withheld and this token takes its place, so the answer is spoken and short like any
 * spoken turn while nothing guessed is handed to the model.
 */
export const VOICE_UNCLEAR_TOKEN = "[[suly-voice-unclear:v1]]";

/** Whether this recording came through as noise. */
export function isUnclearVoice(text: string): boolean {
  return String(text ?? "").includes(VOICE_UNCLEAR_TOKEN);
}

/** The words he actually said, with our marker taken off the front. */
export function stripVoiceMarker(text: string): string {
  return String(text ?? "")
    .replace(VOICE_MARKER_PATTERN, "")
    .split(VOICE_UNCLEAR_TOKEN).join("")
    .trim();
}

/** Whether this message came as a recording. */
export function isVoiceNote(text: string): boolean {
  return VOICE_MARKER_PATTERN.test(String(text ?? ""));
}

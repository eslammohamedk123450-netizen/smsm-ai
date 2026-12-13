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

/** The words he actually said, with our marker taken off the front. */
export function stripVoiceMarker(text: string): string {
  return String(text ?? "").replace(VOICE_MARKER_PATTERN, "").trim();
}

/** Whether this message came as a recording. */
export function isVoiceNote(text: string): boolean {
  return VOICE_MARKER_PATTERN.test(String(text ?? ""));
}

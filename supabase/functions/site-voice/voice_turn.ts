/**
 * One spoken turn on the site: he talks, she answers, and the answer comes back spoken.
 *
 * The order is the whole design, and every step is a module that already exists:
 *
 *   1. hear the recording (`transcribeForUser` - the one Telegram's voice notes use);
 *   2. hand the words to `site-chat`, the same function a typed message goes to, so the answer is
 *      the answer he would have got by typing: one model, one persona, one history, no second path;
 *   3. speak the answer that came back (`speakAnswer` - the one Telegram's voice replies use).
 *
 * What this file will not do:
 *
 *  - It will not write a prompt, pick a model, or edit an answer. The words are site-chat's words.
 *  - It will not lose an answer because the speaking failed: when step 3 fails the text still comes
 *    back, with one Arabic sentence saying the recording did not happen.
 *  - It will not name a provider or pass on a status code in anything he reads. A failure is one
 *    sentence from media_generation.ts.
 *  - It will not run on a typed turn. A turn with no recording never reaches this file, which is
 *    how the text path stays exactly as it was.
 */
import { MediaError, mediaFailureText } from "../_shared/media_generation.ts";
import { MAX_TRANSCRIPT_CHARS, voiceMarker } from "../telegram-webhook/voice_in.ts";

/** What the recording said, when it was heard. */
export type HearFn = (input: {
  bytes: Uint8Array;
  mime: string;
  filename: string;
}) => Promise<{ text: string; seconds: number | null }>;

/** The one answer path: the same function a typed message is sent to. */
export type ChatFn = (input: {
  message: string;
  conversationId: string | null;
  requestId: string | null;
}) => Promise<{ ok: boolean; status: number; answer: string; failure: string | null }>;

/** The words of an answer, as a recording. */
export type SpeakFn = (input: { text: string }) => Promise<{
  ok: boolean;
  bytes: Uint8Array;
  mime: string;
  seconds: number | null;
  failure: string | null;
}>;

export interface VoiceTurnInput {
  audio: Uint8Array;
  mime: string;
  /** The account's own thread, so a spoken turn lands in the conversation he already has. */
  conversationId: string | null;
  /** The page's own id for this turn, handed to site-chat as it hands it on a typed turn. */
  requestId: string | null;
  hear: HearFn;
  chat: ChatFn;
  speak: SpeakFn;
}

export type VoiceTurnResult =
  | {
    kind: "heard";
    /** What she heard, word for word. The page shows it as his own message. */
    transcript: string;
    /** Her answer. The same text a typed turn would have got. */
    text: string;
    /** Whether the answer could be spoken. False never costs him the answer. */
    spoken: boolean;
    audio: Uint8Array | null;
    audioMime: string;
    seconds: number | null;
    /** One Arabic sentence when the answer could not be spoken, otherwise null. */
    note: string | null;
  }
  | { kind: "failed"; status: number; sentence: string };

/** A recording that could not be heard is not a message: it is one sentence and no turn. */
function failed(status: number, sentence: string): VoiceTurnResult {
  return { kind: "failed", status, sentence };
}

/**
 * The sentence for an answer path that did not answer.
 *
 * site-chat returns its own sentence in the body when the model failed, and that sentence is the
 * one he should read. This is only for the case where there is no body to read.
 */
export const NO_ANSWER_SENTENCE = "مش قادر أوصل لسولينا دلوقتي. جرّب تاني بعد شوية.";

export async function voiceTurn(input: VoiceTurnInput): Promise<VoiceTurnResult> {
  if (!input.audio?.length) {
    return failed(422, mediaFailureText(new MediaError("no_source", "site_voice_no_audio")));
  }

  let heard: { text: string; seconds: number | null };
  try {
    heard = await input.hear({
      bytes: input.audio,
      mime: input.mime || "audio/webm",
      filename: filenameFor(input.mime),
    });
  } catch (error) {
    return failed(422, mediaFailureText(error));
  }

  const transcript = String(heard.text ?? "").trim().slice(0, MAX_TRANSCRIPT_CHARS).trim();
  if (!transcript) {
    return failed(422, mediaFailureText(new MediaError("bad_response", "site_voice_empty")));
  }

  /* The same line Telegram's voice notes carry, so a spoken turn is never read as something he
     typed. The words follow it unchanged. */
  let answered: { ok: boolean; status: number; answer: string; failure: string | null };
  try {
    answered = await input.chat({
      message: voiceMarker(transcript),
      conversationId: input.conversationId,
      requestId: input.requestId,
    });
  } catch {
    return failed(502, NO_ANSWER_SENTENCE);
  }

  const answer = String(answered.answer ?? "").trim();
  if (!answered.ok || !answer) {
    return failed(answered.status === 401 ? 401 : 502, answered.failure || NO_ANSWER_SENTENCE);
  }

  let spoken: Awaited<ReturnType<SpeakFn>>;
  try {
    spoken = await input.speak({ text: answer });
  } catch (error) {
    spoken = {
      ok: false,
      bytes: new Uint8Array(0),
      mime: "audio/mpeg",
      seconds: null,
      failure: mediaFailureText(error),
    };
  }

  if (!spoken.ok || !spoken.bytes?.length) {
    return {
      kind: "heard",
      transcript,
      text: answer,
      spoken: false,
      audio: null,
      audioMime: spoken.mime || "audio/mpeg",
      seconds: null,
      note: spoken.failure ?? mediaFailureText(new MediaError("bad_response", "site_voice_empty")),
    };
  }

  return {
    kind: "heard",
    transcript,
    text: answer,
    spoken: true,
    audio: spoken.bytes,
    audioMime: spoken.mime || "audio/mpeg",
    seconds: spoken.seconds ?? null,
    note: null,
  };
}

/**
 * The name the recording is handed over under.
 *
 * A browser records webm/opus (Chrome, Android) or mp4/aac (Safari). The name carries the format
 * because the transcription request sends it as the file's name, and a provider that trusts the
 * name over the bytes would otherwise be handed a webm file called `voice.ogg`.
 */
export function filenameFor(mime: string): string {
  const value = String(mime ?? "").toLowerCase();
  if (value.includes("mp4") || value.includes("m4a") || value.includes("aac")) return "voice.m4a";
  if (value.includes("ogg")) return "voice.ogg";
  if (value.includes("wav")) return "voice.wav";
  if (value.includes("mpeg") || value.includes("mp3")) return "voice.mp3";
  return "voice.webm";
}

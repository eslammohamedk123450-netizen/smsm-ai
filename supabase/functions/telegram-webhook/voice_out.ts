/**
 * Voice out: he asks for a voice, and the answer comes back as one.
 *
 * The words are the same words the answer already had - this module only turns them into a
 * recording. Nothing here changes what she says, so a voice reply and a typed reply say the same
 * thing, which is the point: he asked to hear her, not to get a different answer.
 *
 * What it will not do:
 *  - name the provider, or pass on a status code, in anything he reads;
 *  - read a key out of a prompt, a tool result or a message. The key comes from the vault;
 *  - speak a wall of text. The provider's own limit is the ceiling, and a long answer is spoken
 *    only up to the point where it stops being a sentence someone wants read out loud.
 */
import {
  MAX_TTS_CHARS,
  MediaError,
  mediaFailureText,
  resolveMediaKey,
  speak,
} from "../_shared/media_generation.ts";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type VaultRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message?: string } | null }>;

/**
 * A voice request: a word for a recording, and a word for asking for one.
 *
 * Both are needed. «الصوت مش شغال» has the first and not the second and must stay a conversation
 * about the problem; «ابعتيلي صوت» and «قوليها بصوتك» have both and are a request.
 */
const VOICE_WORD = /(صوت|صوتك|صوتي|صوتيه|صوتية|فويس|voice|vocal)/i;
const ASKING_WORD =
  /(ابعت|ابعتها|ابعتلي|ابعتلى|ابعتيه|عايز|عاوز|ممكن|قولي|قولى|قولها|قولها|سمعني|سمعنى|اتكلمي|send|say|read|speak)/i;

export function wantsVoice(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return VOICE_WORD.test(clean) && ASKING_WORD.test(clean);
}

/** The provider's ceiling, with room for the sentence that is cut at the end. */
export const MAX_SPOKEN_CHARS = Math.min(MAX_TTS_CHARS, 1400);

export interface SpokenResult {
  ok: boolean;
  bytes: Uint8Array;
  mime: string;
  seconds: number | null;
  failure: string | null;
}

function failed(sentence: string): SpokenResult {
  return {
    ok: false,
    bytes: new Uint8Array(0),
    mime: "audio/mpeg",
    seconds: null,
    failure: sentence,
  };
}

/**
 * Speak one answer.
 *
 * A markdown answer is spoken as plain words: the tags and the links would be read out as
 * punctuation. The cut is made at the last sentence end inside the limit, so the recording never
 * stops in the middle of a word.
 */
export function speechText(markdown: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~#>|]+/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= MAX_SPOKEN_CHARS) return plain;
  const cut = plain.slice(0, MAX_SPOKEN_CHARS);
  const lastStop = Math.max(
    cut.lastIndexOf("."),
    cut.lastIndexOf("؟"),
    cut.lastIndexOf("!"),
    cut.lastIndexOf("،"),
  );
  return (lastStop > 40 ? cut.slice(0, lastStop + 1) : cut).trim();
}

export async function speakAnswer(input: {
  text: string;
  userId: string;
  rpc: VaultRpc;
  env?: { get: (key: string) => string | undefined };
  fetchImpl?: FetchLike;
  voiceId?: string;
}): Promise<SpokenResult> {
  const words = speechText(input.text);
  if (!words) {
    return failed(mediaFailureText(new MediaError("no_source", "voice_no_text")));
  }

  let resolved = null;
  try {
    resolved = await resolveMediaKey(
      { rpc: input.rpc },
      input.userId,
      "speechOut",
      input.env ?? Deno.env,
    );
  } catch {
    resolved = null;
  }
  if (!resolved) {
    return failed(mediaFailureText(new MediaError("key_missing", "voice_no_key")));
  }

  try {
    const spoken = await speak({
      text: words,
      key: resolved.key,
      voiceId: input.voiceId,
      fetchImpl: input.fetchImpl,
    });
    if (!spoken.bytes.length) {
      return failed(
        mediaFailureText(new MediaError("bad_response", "voice_empty")),
      );
    }
    return {
      ok: true,
      bytes: spoken.bytes,
      mime: spoken.mime,
      seconds: spoken.seconds,
      failure: null,
    };
  } catch (error) {
    return failed(mediaFailureText(error));
  }
}

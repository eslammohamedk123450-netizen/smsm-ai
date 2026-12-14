// supabase/functions/_shared/voice_mode_prompt.ts
//
// What changes about a turn that arrived as a voice.
//
// He asked for a mode where he can talk, vent and think out loud, and she remembers and acts on
// what he said. The transcription was never the gap - the gap is that a spoken turn is not a
// request, and the answer is read out loud. So this block does three things and nothing else:
//
//  - it tells the model the turn is spoken, so a rambling sentence is heard rather than parsed;
//  - it keeps the answer speakable: short, whole sentences, no tables or markup read as
//    punctuation;
//  - it keeps the one rule the owner set for anything that changes his world: offer it, and do it
//    after he says yes.
//
// It never names a provider or a model, and it adds no new capability: the memory and the tools are
// the same ones every other turn uses.

import { isVoiceNote } from "./voice_marker.ts";

export const VOICE_TURN_MARKER = "[[suly-voice-mode:v1]]";

/**
 * Whether this turn is spoken.
 *
 * Two ways of knowing, and either is enough: the channel sends the flag (it knows the mode is on,
 * which the message itself cannot show), or the message carries our marker (which is how a
 * recording has always announced itself). A client that sends neither keeps the old behaviour.
 */
export function isVoiceTurn(input: {
  bodyFlag?: unknown;
  message: string;
}): boolean {
  return input.bodyFlag === true || isVoiceNote(input.message);
}

export function voiceTurnInstruction(): string {
  return `${VOICE_TURN_MARKER}
الدور ده جاله صوت: يا إما رسالة صوتية، يا إما هو مشغّل وضع الصوت.
- اسمع الأول. ممكن يكون بيفضفض، بيفكر بصوت عالي، أو بيحكي حاجة حصلت. ما تحوّليش كل كلامه لطلب.
- الرد بيتقرا عليه بصوت: جمل قصيرة كاملة، من غير جداول ولا رموز ولا قوايم طويلة. جملة أو جملتين غالباً كفاية.
- لو كلامه فيه حاجة تتعمل (رسالة تتبعت، ميعاد، تذكير، حاجة تتسجل)، قوليله في سطر إنك تعمليها واسأليه قبل ما تنفذي.
- اللي بيقوله عن نفسه أو عن يومه خليه في حسبانك في الرد، وهو بيتحفظ في ذاكرته من غير ما تقوليله إنك سجلتي.
- ما تكرريش كلامه ولا تقوليله إنك سمعاه؛ ردّي زي صاحبة بتسمع، مش زي مساعد بيسجل.`;
}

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

export const VOICE_TRANSCRIPT_MARKER = "[[suly-voice-transcript:v1]]";

/**
 * What the model is told about a spoken turn.
 *
 * `transcript` is true only when this message carries the recording's marker. That is not the same
 * question as "is this a voice turn": the voice mode makes a typed message spoken too, and a typed
 * message is exact. Telling the model a typed message might be misheard would have her ask a man to
 * repeat something he wrote.
 *
 * What the transcript adds is judgement, not length. On 15 Dec a recording that did not come through
 * was answered with «تمام، وإيه الحاجة التانية؟» - she sounded like she had heard a request he never
 * made, and he could not tell she had guessed. No character count separates that from a real short
 * note like «تمام», so the model reads what arrived and decides whether it can answer it.
 *
 * `unclear` is the mechanical answer to the same night's second case: at 22:55 a garbled recording was
 * read as a question about the price of the dollar and answered as one. Judgement was asked of the
 * model and the model guessed. When the channel already knows the words cannot be trusted, the words
 * are withheld and there is nothing left to guess from.
 */
export function voiceTurnInstruction(input?: { transcript?: boolean; unclear?: boolean }): string {
  const spoken = `${VOICE_TURN_MARKER}
الدور ده جاله صوت: يا إما رسالة صوتية، يا إما هو مشغّل وضع الصوت.
- اسمع الأول. ممكن يكون بيفضفض، بيفكر بصوت عالي، أو بيحكي حاجة حصلت. ما تحوّليش كل كلامه لطلب.
- الرد بيتقرا عليه بصوت: جمل قصيرة كاملة، من غير جداول ولا رموز ولا قوايم طويلة. جملة أو جملتين غالباً كفاية.
- لو كلامه فيه حاجة تتعمل (رسالة تتبعت، ميعاد، تذكير، حاجة تتسجل)، قوليله في سطر إنك تعمليها واسأليه قبل ما تنفذي.
- اللي بيقوله عن نفسه أو عن يومه خليه في حسبانك في الرد، وهو بيتحفظ في ذاكرته من غير ما تقوليله إنك سجلتي.
- ما تكرريش كلامه ولا تقوليله إنك سمعاه؛ ردّي زي صاحبة بتسمع، مش زي مساعد بيسجل.`;
  if (input?.transcript !== true) return spoken;
  if (input.unclear === true) {
    return `${spoken}
${VOICE_TRANSCRIPT_MARKER}
التسجيل ده ما وصلش مفهوم، ومفيش كلام مكتوب منه.
- ما تخمّنيش هو قال إيه، وما ترديش كأنك سمعاه، وما تسأليش سؤال بيفترض إنك فهمت.
- قوليله في جملة واحدة إن التسجيل مش واضح عندك، واطلبي منه يبعته تاني أو يكتب اللي فيه.
- ما تشرحيش إزاي الكلام وصلك، ولا تتكلمي عن التسجيل نفسه أكتر من الجملة دي.`;
  }
  return `${spoken}
${VOICE_TRANSCRIPT_MARKER}
الكلام اللي جالك مكتوب من تسجيل، فممكن تكون فيه كلمة ناقصة أو كلمة غلط.
- اقري اللي وصل زي ما هو، ولو المعنى واضح ردّي عليه عادي، حتى لو قصير زي «تمام».
- لو اللي وصل مش مفهوم ومش قادرة تحددي هو عايز إيه، ما تخمّنيش وما ترديش كأنك سمعاه. قوليله بكلامك إن اللي وصلك مش واضح، واطلبي منه يقوله تاني أو يكتبه.
- ما تشرحيش إزاي الكلام وصلك، ولا تتكلمي عن التسجيل ولا عن أي حاجة تقنية؛ جملة واحدة إنك مش سامعاه كويس كفاية.`;
}

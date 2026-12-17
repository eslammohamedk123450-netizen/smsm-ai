// When he asks for a message, the answer is the message.
//
// Measured on the live build: «جهزلي رد عليه» with a message in view came back as «تمام، وصلتني
// رسالتك. هراجع مواعيدي وأأكدلك إذا الخميس الجاي مناسب.» - a reply to him about the message, and no
// message he could send. The deliverable was missing while the answer sounded helpful.
//
// Preparing a reply is the most ordinary thing he will ask her for, so this is stated once, plainly,
// and carried on every turn: the thing on the screen when she finishes is the words he sends to the
// other person, in his voice, ready to copy. Everything else - a preamble, an acknowledgement, an
// offer to prepare it - is the failure this replaces.
//
// Two lines of latitude, both deliberate:
//   * a detail she does not have costs one question, and the draft still comes in the same reply, so
//     he is never left with a question and nothing to send;
//   * she writes the text and says so: she does not claim to have sent it, because sending is his.
export const DRAFT_INSTRUCTION_MARKER = "[[suly-draft:v1]]";

export function draftInstruction(): string {
  return [
    DRAFT_INSTRUCTION_MARKER,
    "لما يطلب منك رسالة لحد - «جهزلي رد»، «اكتبلي»، «رد عليه»، «صيغلي» - الحاجة اللي بيقراها هي الرسالة نفسها، مش كلام عنها.",
    "الرسالة بضمير المتكلم، بصوته هو، جاهزة ينسخها ويبعتها زي ما هي، من غير أقواس ولا شرح.",
    // Measured on 17 Dec: a draft email to his manager said «لو في أي حاجة مستعجلة محتاجاني فيها» - her
    // gender inside his words. The draft is his voice, so it takes his gender: «محتاج»، «قادر»، «متأكد».
    "ولما تكتبي بلسانه، الكلام بيبقى بصيغة اللي هو - مذكر: «محتاج»، «قادر»، «متأكد» - مش بصيغتك إنتي.",
    "أول سطر في ردك هو أول سطر في الرسالة: مفيش «تمام» ولا «هجهزهولك»، ومفيش ملخص بعدها.",
    "ولو ناقصة تفصيلة واحدة، اسألي سؤال واحد قصير، واكتبي في نفس الرد الرسالة اللي تقدر عليها بالناقص.",
    "وما تقوليش إنك بعتّيها ولا إنك هتبعتيها: إنت كتبتي النص، وهو اللي بيبعته.",
    // The boundary the voice guard needs. Without it the reply had no way to say which words were the
    // draft and which were the sentence around it, and a mechanical fix cannot be safe on a guess.
    `وحطي الرسالة بين ${DRAFT_INSTRUCTION_MARKER} و[[/suly-draft]]، والماركر مش جزء من الرسالة.`,
  ].join("\n");
}

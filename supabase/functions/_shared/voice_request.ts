// A voice request, recognised the same way everywhere it matters.
//
// «ابعتيلي صوت» is not a task. It is a request for a recording of an answer, and the answer has to
// come from the chat path: sent to the tool loop it became a tool step, the step failed, and the
// failure was read out loud in a recording. So the same test that the channel uses to decide it will
// speak the reply is also the test the router uses to decide the reply comes from chat.
//
// Both words are needed: «الصوت مش شغال» has the first and not the second, and must stay a
// conversation about the problem.
const VOICE_WORD = /(صوت|صوتك|صوتي|صوتيه|صوتية|فويس|voice|vocal)/i;
const ASKING_WORD =
  /(ابعت|ابعتها|ابعتلي|ابعتلى|ابعتيه|عايز|عاوز|ممكن|قولي|قولى|قولها|سمعني|سمعنى|اتكلمي|send|say|read|speak)/i;

export function wantsVoice(text: string): boolean {
  const clean = String(text ?? "").trim();
  if (!clean) return false;
  return VOICE_WORD.test(clean) && ASKING_WORD.test(clean);
}

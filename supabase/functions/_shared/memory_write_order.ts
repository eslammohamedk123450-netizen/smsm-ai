// supabase/functions/_shared/memory_write_order.ts
//
// Which of the two writes goes first when a turn ends.
//
// It used to be the reply first and the memory second. Measured on 15 Dec: a fact he said in a turn
// was stored on one turn and vanished on the next, and the turns that lost it were the slow ones -
// the reply row was already written when the judgement's promise died with the response. A reply
// that stands while the fact behind it is lost is the same class of defect as a promise with no row:
// what the person sees says the work happened and the record says it did not.
//
// So the memory goes first. A turn that dies between the two writes loses the sentence, which he can
// ask for again, instead of the fact, which he cannot. And a memory write that fails is reported to
// the caller rather than swallowed, so the turn can record that it answered without keeping anything.
/**
 * What she says when the write did not land.
 *
 * The approved shape, from the memory lane's own rule: the store is never described when it worked,
 * and a failure is never hidden. A turn that keeps nothing and says nothing is the worst of both -
 * he believes a fact is remembered and it is gone. So the sentence says it, in her voice, with no
 * reason attached, and the attempt row carries the diagnosis for us.
 */
export const MEMORY_FAILED_SENTENCE = "معلش، اللي قلتهولي دلوقتي مش متسجل عندي.";

export async function writeMemoryThenPersist(
  write: () => Promise<void>,
  persist: (delivered: string) => Promise<void>,
  text: string,
): Promise<{ memoryWritten: boolean; text: string }> {
  let memoryWritten = true;
  await write().catch(() => {
    memoryWritten = false;
  });
  const delivered = memoryWritten ? text : `${text}\n\n${MEMORY_FAILED_SENTENCE}`;
  await persist(delivered).catch(() => {});
  return { memoryWritten, text: delivered };
}

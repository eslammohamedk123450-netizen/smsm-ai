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
export async function writeMemoryThenPersist(
  write: () => Promise<void>,
  persist: () => Promise<void>,
): Promise<{ memoryWritten: boolean }> {
  let memoryWritten = true;
  await write().catch(() => {
    memoryWritten = false;
  });
  await persist().catch(() => {});
  return { memoryWritten };
}

// supabase/functions/ai-router/skills/observed.ts
//
// What a read actually returned, as a number a row can carry.
//
// Measured on 16 Dec: the two Gmail read rows from 13 Dec stored {ok:true, refused:null, files:0}
// and nothing else. `files` is the count of documents the skill produced, which a mail read never
// produces, so the only number on those rows could not describe the thing it sat next to - and the
// payload that could was never stored. The question "did his inbox have anything" was therefore
// unanswerable from the row, and would have stayed unanswerable after any test he ran.
//
// The rule here is the one the whole night has been about: a count we could not take is null, never
// zero. Zero is a claim about his mailbox; null says we could not read the answer.

const COUNTABLE_KEYS = ["messages", "items", "threads", "drafts", "labels", "data", "list"] as const;

export function countObserved(data: unknown): number | null {
  if (Array.isArray(data)) return data.length;
  if (data && typeof data === "object") {
    for (const key of COUNTABLE_KEYS) {
      const value = (data as Record<string, unknown>)[key];
      if (Array.isArray(value)) return value.length;
    }
  }
  return null;
}

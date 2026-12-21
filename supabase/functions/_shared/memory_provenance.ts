// Where a memory is allowed to come from.
//
// The reader has always dropped a memory whose source is a probe's conversation
// (`dropProbeSourced` in memory_scopes.ts). That was the net, and a net is not the fix: on 21 Dec the
// table held 474 rows, 417 of them sourced from conversations a measurement opened, because nothing
// stopped the write. A row that has to be filtered out on every read should not be written at all.
//
// So the refusal lives at the writer, and the reader keeps its filter as the second lock rather than
// the only one.
//
// The rule is `is_test` and nothing else. A title was here for an hour on 21 Dec and the reviewer
// killed it: a conversation's title is its first message (`telegram-webhook/handler.ts:472`), so
// «إيه رأيك في الharness الجديد؟» - an ordinary sentence from a real person - made every memory of
// that conversation refused. `is_test` is set by the harness itself; a title is a guess about a
// person's words, and a guard that loses a real memory is worse than the pollution it prevents.

const UUID_SHAPED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A conversation the harness itself marked as a test. The flag, and only the flag. */
export async function isProbeConversation(
  store: unknown,
  sourceRef: string | null | undefined,
): Promise<boolean> {
  const id = String(sourceRef ?? "").trim();
  // A label is not a conversation: «telegram 2026-12-11 16:01» cannot be looked up, and a row with a
  // label source is not a probe's row.
  if (!UUID_SHAPED.test(id)) return false;
  const client = store as { from?: (table: string) => unknown } | null;
  if (typeof client?.from !== "function") return false;
  try {
    const query = (client as { from: (table: string) => any }).from("suly_conversations")
      .select("is_test")
      .eq("id", id)
      .maybeSingle();
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data?.is_test === true;
  } catch (error) {
    // Failing open is the right direction: losing a real person's memory because one lookup broke is
    // worse than keeping a probe's row, which the reader still drops. It must not be silent, or the
    // guard disappears and nothing in the record says so.
    console.warn(
      "memory_provenance_unavailable",
      JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
    );
    return false;
  }
}

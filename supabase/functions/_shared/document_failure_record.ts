// The row a document failure writes, and what happens when writing it fails too.
//
// Owner's instruction, 21 Dec: a guard that closes a door without a row is the defect we spent the
// morning on - the image counter closed a service and `suly_turn_failures` held nothing for it. So the
// call that writes the row is wrapped once, in one place, and a refusal is not silence: the row is the
// first attempt and the console line is the second, so a failing recorder still leaves a trace.

export type TurnFailureWriter = (input: { requestId: string; step: string; reason: string; detail: string }) => Promise<unknown>;

export async function recordDocumentFailure(
  write: TurnFailureWriter,
  input: { requestId: string; reason: string; detail: string },
  log: (line: string) => void = (line) => console.error(line),
): Promise<"written" | "logged"> {
  const detail = String(input.detail ?? "").slice(0, 300);
  try {
    await write({ requestId: input.requestId, step: "act", reason: input.reason, detail });
    return "written";
  } catch (error) {
    log(`could not record ${input.reason} for ${input.requestId}: ${error instanceof Error ? error.message : String(error)} detail=${detail}`);
    return "logged";
  }
}

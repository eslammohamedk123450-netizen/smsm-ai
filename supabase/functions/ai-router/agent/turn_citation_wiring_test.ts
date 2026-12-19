// supabase/functions/ai-router/agent/turn_citation_wiring_test.ts
//
// The defect this is written against: the citation column was live, the writer read turn.messageId,
// and every row the router wrote still landed with source_message_id null. The id was never broken -
// judgeDeliveredTurn simply did not carry it, and the field existed because the Telegram door passed
// it. Measured 16 Dec: 85 memory rows, none cited.
//
// index.ts cannot be run in a test, so the wiring is read: the door must accept the message id, pass
// it on to the judgement, and both of its callers must hand it the id of the row his words were
// stored as - the same id the request claim was made against, so the citation names the message the
// account actually has.

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

Deno.test("the router's judgement door carries the message id it was given", () => {
  const start = source.indexOf("async function judgeDeliveredTurn(");
  check(start > 0, "judgeDeliveredTurn is not where it was");
  const end = source.indexOf("Deno.serve(", start);
  check(end > start, "the end of judgeDeliveredTurn is not where it was");
  const door = source.slice(start, end);
  check(door.includes("messageId?: string | null;"), "the door does not accept the message id");
  check(door.includes("messageId: input.messageId ?? null,"), "the door accepts the id and does not pass it to the judgement");
});

Deno.test("every turn that writes memory hands the door the id of his message row", () => {
  // Three doors since 19 Dec: the judgement now starts beside the answer on both paths, and the
  // call after the reply stays as the fallback for the turn whose early start had no key.
  const callers = source.split("judgeDeliveredTurn(supabase, ").slice(1);
  check(callers.length === 3, `expected three memory doors, found ${callers.length}`);
  for (const caller of callers) {
    const block = caller.slice(0, 600);
    check(block.includes("messageId: userMessageId,"), "a memory door is called without the id of his message row");
    check(block.includes("stampId: turnStamp.stampId"), "a memory door lost its stamp, so the settle has nothing to fold into");
  }
});

Deno.test("the id handed to the door is the one the request was claimed against", () => {
  // If the cited id were some other id, the citation would name a row that is not the message. The
  // claim is made with p_user_message_id: userMessageId, so the same variable must be the one the
  // memory door receives.
  check(source.includes("p_user_message_id: userMessageId,"), "the request is no longer claimed against userMessageId");
  check(
    source.includes("const userMessageId = typeof body.user_message_id === \"string\" ? body.user_message_id : null;"),
    "userMessageId no longer comes from the request body",
  );
});

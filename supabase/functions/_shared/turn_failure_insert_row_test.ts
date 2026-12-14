import { turnFailureInsertRow } from "./turn_failure.ts";

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const CONV = "f8900538-047f-4ecb-9c63-503519f0079e";

Deno.test("a test turn is written as a test turn", () => {
  const row = turnFailureInsertRow({ userId: "u-1", conversationId: CONV, isTest: true }, {
    requestId: "r-1",
    step: "serve",
    reason: "action_claim_blocked",
    detail: "claim:x",
    modelIdentifier: "m",
  });
  check(row.is_test === true, "a turn in a conversation flagged is_test was written as a person's turn");
  check(row.conversation_id === CONV, "the conversation id was dropped");
  check(row.user_id === "u-1", "the account was dropped");
});

Deno.test("a person's turn is not written as a test turn", () => {
  const row = turnFailureInsertRow({ userId: "u-1", conversationId: CONV, isTest: false }, {
    requestId: "r-1",
    step: "serve",
    reason: "action_claim_blocked",
  });
  check(row.is_test === false, "a person's turn was written as a test turn");
});

Deno.test("a turn with no conversation still writes its cause", () => {
  const row = turnFailureInsertRow({ userId: "u-1", conversationId: null, isTest: null }, {
    requestId: "r-1",
    step: "serve",
    reason: "action_claim_blocked",
  });
  check(row.conversation_id === null, "a null conversation became something else");
  check(row.is_test === false, "an unknown flag was guessed true");
  check(row.reason === "action_claim_blocked", "the reason did not survive");
});

Deno.test("an id that is not a uuid is dropped instead of failing the row", () => {
  const row = turnFailureInsertRow({ userId: "u-1", conversationId: "not-a-uuid", isTest: false }, {
    requestId: "r-1",
    step: "serve",
    reason: "action_claim_blocked",
  });
  check(row.conversation_id === null, "a non-uuid conversation id was kept");
});

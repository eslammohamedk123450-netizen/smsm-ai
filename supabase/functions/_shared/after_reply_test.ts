// The order of the last two steps of a handoff turn, tested by running it.
//
// The property is that the reply is finished before the work is opened, and that the acknowledgement
// is never spoken twice. Both are observed by recording the calls, so reordering the two steps or
// inverting the acknowledgement makes this test fail without anyone editing a string.

import { afterReply } from "./after_reply.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("the reply is finished before the work is opened", async () => {
  const calls: string[] = [];
  const result = await afterReply(
    async () => {
      calls.push("finish");
      return "finished";
    },
    async (decision) => {
      calls.push(decision.acknowledge ? "handoff:speaks" : "handoff:silent");
    },
    false,
  );
  check(result === "finished", "the value of finishing is not passed through");
  check(calls.join(",") === "finish,handoff:speaks", "the work was opened before the reply was finished, or not at all: " + calls.join(","));
});

Deno.test("the words he already read are the acknowledgement, so the handoff stays silent", async () => {
  const calls: string[] = [];
  await afterReply(
    async () => {
      calls.push("finish");
      return null;
    },
    async (decision) => {
      calls.push(decision.acknowledge ? "handoff:speaks" : "handoff:silent");
    },
    true,
  );
  check(calls.join(",") === "finish,handoff:silent", "the handoff said it again after he had already read it: " + calls.join(","));
});

Deno.test("a handoff that throws still means the reply was finished first", async () => {
  const calls: string[] = [];
  let thrown = false;
  try {
    await afterReply(
      async () => {
        calls.push("finish");
        return null;
      },
      async () => {
        calls.push("handoff");
        throw new Error("the queue is down");
      },
      false,
    );
  } catch {
    thrown = true;
  }
  check(thrown, "a failed handoff was swallowed");
  check(calls.join(",") === "finish,handoff", "the reply was not finished before the handoff ran: " + calls.join(","));
});

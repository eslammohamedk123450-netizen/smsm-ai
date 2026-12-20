// The handoff is wired, not just written.
//
// Every rule below is one line of the router or of a worker, and each one is load-bearing: without it
// the module compiles, its own tests pass, and the person still waits for the work or reads a fence
// and a raw JSON body. This is the same guard shape as plain_chat_test.ts: the source is the thing
// that has to hold, because the alternative is a test that mocks the router it is testing.

import { classifyIntent } from "../../_shared/intent_classifier.ts";
import { chooseTurnExecutionMode } from "./turn_execution_mode.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function read(path: string): Promise<string> {
  return await Deno.readTextFile(new URL(path, import.meta.url));
}

Deno.test("plain chat is offered the one door, and nothing else", async () => {
  const index = await read("../index.ts");
  check(index.includes('from "../_shared/chat_work.ts"'), "the router does not import the handoff");
  check(index.includes("workBlockInstruction()"), "the chat prompt carries no instruction about the block");
  // The instruction is added on the plain path only: the agent path already has tools.
  const plainBranch = index.slice(index.indexOf("if (basicChatOnly) {"), index.indexOf("if (basicChatOnly) {") + 700);
  check(plainBranch.includes("workBlockInstruction()"), "the instruction is not inside the plain-chat branch");
});

Deno.test("the block is held back as it streams and read before the reply is stored", async () => {
  const index = await read("../index.ts");
  check(index.includes("const workFilter = createWorkBlockFilter();"), "the stream has no block filter");
  // The seam moved when the warmth gate was added: what the refusal gate releases now goes through
  // warmthGate and then the block filter, inside one paint function. The property is unchanged - every
  // chunk the stream paints passes the block filter, and what the turn keeps is the filtered text.
  check(index.includes("publish(gated.emitText);"), "the stream does not pass through the gate seam");
  check(index.includes("const visible = workFilter.push(text);"), "the stream does not pass through the filter");
  check(index.includes("fullContent += visible;"), "the filtered text is not what the turn keeps");
  const flushAt = index.indexOf("const workTail = workFilter.flush();");
  const persistAt = index.indexOf("const messageId = await persistAssistant(supabase, conversationId, user.id, billingTaskId, activeCandidate, fullContent);");
  check(flushAt > 0, "the stream never flushes the filter");
  check(persistAt > flushAt, "the reply is stored before the block is removed from it");
  check(index.includes("const streamedWork = readWorkBlock(fullContent);"), "the stream never reads the order");
});

Deno.test("the work is opened after the reply, never before, and never as words", async () => {
  const index = await read("../index.ts");
  const helper = index.slice(index.indexOf("const handOffReply = async"), index.indexOf("const handOffReply = async") + 900);
  check(helper.includes("handOffWork("), "the reply helper does not open the work");
  check(helper.includes("wakeChatWorker("), "the worker is never woken");
  check(!helper.includes("jsonResponse"), "the handoff writes a response body");
  check(!helper.includes("content +="), "the handoff writes words");
  // The order and the silence are behaviour, so they are tested by running them: see
  // _shared/after_reply_test.ts, which finishes a reply, opens a work, and records which happened
  // first and whether the handoff spoke. Reordering the two steps there makes that test fail, and so
  // does inverting the acknowledgement. What is checked here is only that the router still goes
  // through that tested step instead of calling the two in its own order.
  check(index.includes("await afterReply("), "the router no longer uses the tested handoff order");
  const plainRead = index.indexOf("const plainWork = basicChatOnly ? readWorkBlock(content) : null;");
  const plainPersist = index.indexOf("const messageId = await persistAssistant(supabase, conversationId, user.id, billingTaskId, winner, content);");
  check(plainRead > 0 && plainPersist > plainRead, "the plain turn stores the block in the message");
});

Deno.test("the handed-off turn runs the agent path, and only with the queue's own proof", async () => {
  // The path half is behaviour now: the decision moved into agent/turn_execution_mode.ts on 18 Dec, so
  // it is called instead of read. This test used to assert that the line `const executionMode:
  // ExecutionMode = chatWorkCall ? "agent"` existed in index.ts - which went red the day the line
  // moved, and would have stayed green if the arm had been deleted and the string left behind.
  for (const requestedMode of ["chat", "agent", "auto", undefined] as const) {
    check(
      chooseTurnExecutionMode({
        requestedMode,
        chatWorkCall: true,
        plainChat: true,
        internalBrainCall: false,
        intent: classifyIntent("لخص لي الفصل التاني").intent,
        hasConnectorRequest: false,
        hasAttachments: false,
        latestUserMessage: "لخص لي الفصل التاني",
        previousUserMessages: [],
      }) === "agent",
      `a work turn was forced back to plain chat (requested mode: ${requestedMode ?? "absent"})`,
    );
  }
  // The proof half is a request header comparison inside handleRequest, which no test can import.
  // It stays text, and it is named as text.
  const index = await read("../index.ts");
  check(index.includes('req.headers.get("x-suly-chat-work-key") === serviceRoleKey'), "the work route has no proof");
  // The switch is consulted at every place that can open or describe work, and it is given the
  // conversation's own is_test flag. Pinning the whole call is what turned this red on a change that
  // added that flag, so it pins what carries the rule: the account check stays, and the flag travels
  // with it to every site rather than to the one that happened to be edited.
  // The switch is consulted at every site that can open or describe work, and it carries the
  // conversation's own is_test flag. That flag used to live only on deploy/bench* (b4422c3d) and this
  // test asserted the bare call because that was all the live tree did; the live tree has it now, so
  // the test asserts the shipped shape and a site that drops the flag is red.
  const switchCalls = index.match(/chatWorkEnabled\(user\.id, \{ isTest: conversationIsTest \}\)/g) ?? [];
  check(switchCalls.length >= 3, "the switch is not consulted with the conversation's test flag at every site that decides: " + switchCalls.length);
  const bare = index.match(/chatWorkEnabled\(user\.id\)/g) ?? [];
  check(bare.length === 0, "a site still calls the switch without the test flag: " + bare.length);
  check(index.includes("if (!basicChatOnly || !chatWorkEnabled(user.id"), "the handoff can run on the agent path, or ignores its switch");
});

Deno.test("she reads what is in flight on every plain turn", async () => {
  const index = await read("../index.ts");
  // The rows are read into a name first, because the answer guard needs to know whether anything is
  // running before it lets a reply promise a coming result. The read is the same read, on the same
  // turn; only the shape of the line changed (16 Dec).
  check(index.includes("const inFlightRows = basicChatOnly ? await readInFlight(supabase, { userId: user.id }) : [];"), "the in-flight record is not read");
  check(index.includes("inFlightBlock(inFlightRows, conversationId, new Date())"), "the in-flight record does not reach the block");
  check(index.includes("const jobRunning = inFlightRows.length > 0;"), "nothing tells the answer guard whether a job is running");
  const blocks = index.slice(index.indexOf("const contextBlocks = (basicChatOnly"), index.indexOf("const contextBlocks = (basicChatOnly") + 500);
  check(blocks.includes("inFlight"), "the in-flight record never reaches the prompt");
});

Deno.test("both the worker and the tick can run a chat job", async () => {
  const worker = await read("../../agent-task-worker/index.ts");
  const scheduler = await read("../../agent-task-scheduler/index.ts");
  check(worker.includes('job.job_type === "chat_work"'), "the worker cannot run a chat job");
  check(worker.includes("speakUnspokenFailures("), "the worker never speaks for a job the queue killed");
  const chatBranch = scheduler.indexOf('job.job_type === "chat_work"');
  const fallback = scheduler.indexOf('errorCode: "unsupported_job_type"');
  check(chatBranch > 0, "the tick cannot run a chat job");
  // The fallback stays for genuinely unknown types, and a chat job must be dispatched before it.
  check(chatBranch < fallback, "a chat job still reaches the unsupported-type fallback");
});

// Our notes are ours: the step note never takes the person's turn, and the closing fact for a turn
// with no step behind it does not apologise for a step that never ran.
//
// Both are the same defect seen twice on 15 Dec: a dollar question was answered with «خطوة التنفيذ
// اللي كانت جاهزة مكانتش سليمة، فوقفت» - a sentence about a step that never existed - and a repair
// call whose last turn was our own operator note was answered as though the note were his message.
import { assert, assertEquals } from "jsr:@std/assert";
import { CLOSING_FACT_CODES, CLOSING_FACTS, closingFactLine } from "./closing_turn.ts";
import { parseAgentDecision } from "../ai-router/agent/orchestrator.ts";

const index = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));

Deno.test("a step-zero invalid decision has its own fact, and it does not claim a step was stopped", () => {
  assertEquals(CLOSING_FACT_CODES.has("invalid_decision_at_step_zero"), true, "the step-zero code is not a closing code");
  const fact = closingFactLine("invalid_decision_at_step_zero");
  assert(fact !== null, "no fact line for a step-zero invalid decision");
  assertEquals(fact!.includes("وقفت"), false, `the step-zero fact still says a step was stopped: ${fact}`);
  // The stopped-step line stays where a step really did run, and the two are not the same sentence.
  const withStep = closingFactLine("invalid_decision");
  assert(withStep !== null, "invalid_decision lost its fact");
  assertEquals(withStep === fact, false, "the two events share one sentence again");
});

Deno.test("the closing turn picks the step-zero fact only when no tool step ran", () => {
  const at = index.indexOf('"invalid_decision_at_step_zero"');
  if (at < 0) throw new Error("index.ts never asks for the step-zero fact");
  const region = index.slice(Math.max(0, at - 400), at + 200);
  if (!region.includes("completedToolSteps === 0")) {
    throw new Error("the step-zero fact is not gated on a turn with no completed tool step");
  }
});

Deno.test("the step note rides in the system message, not in the person's turn", () => {
  if (!index.includes("const STEP_NOTE_LABEL")) throw new Error("the note label is gone");
  // The planning call: one system message that carries the note, and no trailing note as a user turn.
  // The planner's own call, not the chat-door step that also builds planning messages.
  const noteAt = index.indexOf("const plannerStepNote");
  if (noteAt < 0) throw new Error("the step note is gone");
  const planAt = index.indexOf("const planningMessages: ChatMessage[] = [", noteAt);
  if (planAt < 0) throw new Error("the planning messages are gone");
  const planEnd = index.indexOf("const requestMessages", planAt);
  if (planEnd < 0) throw new Error("the planning call has no request messages");
  const plan = index.slice(planAt, planEnd);
  if (!plan.includes("STEP_NOTE_LABEL")) throw new Error("the planning system message no longer carries the note");
  if (plan.includes("foldPlannerNotes(plannerStepNote, plannerCorrections) }")) {
    throw new Error("a bare note is appended as a user turn again");
  }
  // The repair call: the last user turn is his message, and the note is in the system message.
  const repairAt = index.indexOf("const repairMessages = [");
  if (repairAt < 0) throw new Error("the repair call is gone");
  const repairEnd = index.indexOf("const repairReady", repairAt);
  if (repairEnd < 0) throw new Error("the repair call has no candidate");
  const repair = index.slice(repairAt, repairEnd);
  if (!repair.includes("STEP_NOTE_LABEL")) throw new Error("the repair call no longer carries the labelled note");
  const lastUser = repair.lastIndexOf('role: "user"');
  const lastUserText = repair.slice(lastUser, lastUser + 120);
  if (!lastUserText.includes("latestUserMessage")) {
    throw new Error(`the repair call does not end on his message: ${lastUserText}`);
  }
});

Deno.test("a prose reply to a repair call is refused, not accepted as the answer", () => {
  if (index.includes("parseAgentProseAnswer(repairCollected.content)")) {
    throw new Error("the repair reply is accepted as prose again");
  }
  const at = index.indexOf("const repaired = parseAgentDecision(repairCollected.content)");
  if (at < 0) throw new Error("the repair reply is no longer required to be a decision");
});

Deno.test("a clarify reply that arrives as text ends the turn with the question", () => {
  // The picture request came back as «إيه اللي مش واضح في الرسالة دي؟» and the envelope guard turned
  // that into a failed attempt, three times. A clarify envelope is a decision, so the parser is asked
  // first and only what it refuses reaches the guard.
  const clarify = '```json\n{"action":"clarify","question":"إيه اللي مش واضح في الرسالة دي؟"}\n```';
  const decision = parseAgentDecision(clarify);
  assertEquals(decision?.action, "clarify");
  if (decision?.action !== "clarify") throw new Error("unreachable");
  assertEquals(decision.question.includes("مش واضح"), true, decision.question);
  // And the order in the loop is what makes that reachable: the parser runs before the guard.
  const parserAt = index.indexOf("const parsedNative = parseAgentDecision(nativeAnswer)");
  const guardAt = index.indexOf("const envelope = readDecisionEnvelope(nativeAnswer)");
  if (parserAt < 0) throw new Error("the native path no longer asks the parser first");
  if (guardAt < 0) throw new Error("the envelope guard is gone from the native path");
  if (parserAt > guardAt) throw new Error("the envelope guard runs before the parser again, so a clarify reply is refused");
});

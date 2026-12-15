// agent/chat_door.ts
//
// The door in plain chat.
//
// Plain chat is a model with no hands: it carries no tool list, so every request that needs one has to
// be caught by a word matcher upstream and moved into agent mode. That is why the matchers exist, and
// it is why deleting them one at a time did nothing while chat stayed handless.
//
// This gives chat exactly one hand: it may open a family, and then use what it opened. One tool on the
// first step, the opened family's tools on the next, and nothing else. A greeting pays the door's
// description and no definitions; a turn that opens a family pays that family and only that family.
//
// The one rule that is different from agent mode, and the reason this is not simply "chat enters the
// loop": opening a family permits a tool and never requires one. In agent mode the planner opening a
// family is itself the decision to work, so a prose answer after a door call is refused and corrected.
// In chat she may open a family, look at what is in it, and answer from what she already knows. A door
// call is not a claim that work is needed; it is a claim that she looked.
//
// The transport is not decided here. A decision is respond or tool, exactly as the loop speaks it
// today, so when the decision call moves from a JSON protocol to native tool parameters this module
// does not change: only whoever writes the decision does.

import {
  capabilityDoorTool,
  doorOpenedNote,
  doorRefusalNote,
  familyFromDoorInput,
  resolveRoute,
  type RouteDecision,
} from "./capability_door.ts";
import { doorFamilyNames, familySkillTools } from "./skill_tools.ts";
import {
  runAgentLoop,
  type AgentDecision,
  type AgentMessage,
  type AgentTool,
} from "./orchestrator.ts";

/** The door tool's name, as the loop and the model both see it. */
export const CHAT_DOOR_TOOL = "capability.open";

/**
 * Open, use, answer. Three steps, because the useful shape of a chat turn that does work is exactly
 * that: one step to open, one to call, one to say what happened. A turn that answers straight away
 * spends one.
 */
export const CHAT_DOOR_MAX_STEPS = 3;

export interface ChatDoorTurn {
  /** The conversation as the loop reads it. The current message is the last one. */
  messages: AgentMessage[];
  /** Who writes the decision. Injected, so the transport can change without this file changing. */
  plan(messages: AgentMessage[], tools: AgentTool[], step: number): Promise<AgentDecision>;
  /** How a real skill runs. The door never reaches it: the door runs nothing. */
  run(tool: string, input: Record<string, unknown>): Promise<unknown>;
  /** The person's own message, for the floor. A fact about the text, not a reading of its meaning. */
  text?: string;
  isCancelled?(): Promise<boolean>;
}

export interface ChatDoorResult {
  /** The words for the person. Empty when the turn did not reach an answer. */
  answer: string;
  /** What the words opened and what the door added. Recorded, never inferred afterwards. */
  route: RouteDecision;
  /** The families the door actually opened, in the order it opened them. */
  opened: string[];
  /** How many loop steps the turn spent. One for a plain answer. */
  steps: number;
  /**
   * True when the turn produced no answer of its own: the caller keeps its own path, so a chat turn
   * that breaks in the door is still a chat turn and not a lost message.
   */
  fallback: boolean;
  reason?: string;
}

/**
 * One chat turn with the door. Never throws: a failure comes back as `fallback: true`, because the
 * person's message must still be answerable by the path that was there before this module existed.
 */
export async function runChatDoorTurn(turn: ChatDoorTurn): Promise<ChatDoorResult> {
  const floor = resolveRoute({ text: turn.text ?? "" });
  /**
   * The families the door actually opened, which is not the same list as the ones the words opened.
   *
   * This distinction is the whole cost rule: chat carries one tool at step 0 even when the sentence
   * names a service, and a family's definitions are paid for only when the model asks for that family.
   * So a door call for a family the words also opened still opens it - the model asking is what makes
   * it worth paying for, and `resolveRoute`'s "the door only adds" rule is about not closing the floor,
   * not about refusing to pay for it.
   */
  const opened: string[] = [];
  const route = (): RouteDecision => resolveRoute({ text: turn.text ?? "", doorCalls: opened });

  const surface = (): AgentTool[] => [capabilityDoorTool(), ...toolsForFamilies(opened)];

  try {
    const result = await runAgentLoop({
      messages: turn.messages,
      tools: surface(),
      toolsFor: surface,
      maxSteps: CHAT_DOOR_MAX_STEPS,
      plan: turn.plan,
      // The rule: opening a family permits a tool and never requires one.
      toolWorkRequired: () => false,
      userMessage: turn.text,
      isCancelled: turn.isCancelled,
      execute: async (tool, input) => {
        if (tool !== CHAT_DOOR_TOOL) return await turn.run(tool, input);
        const family = familyFromDoorInput(input);
        if (!family) {
          return { status: "refused", family: null, tools: [], note: doorRefusalNote([String(input.family ?? "")]) };
        }
        const familyTools = toolsForFamilies([family]);
        if (familyTools.length > 0 && !opened.includes(family)) opened.push(family);
        const names = familyTools.map((candidate) => candidate.name);
        return { status: "opened", family, tools: names, note: doorOpenedNote(family, names) };
      },
    });

    // Nothing was opened, so the door was not needed: the answer belongs to the path that would have
    // written it without a door, in the words that path uses, not in a planner's. This is the case
    // the caller tests first, and it is why this module never returns a prose answer of its own for a
    // turn that opened nothing.
    if (opened.length === 0) {
      return { answer: "", route: route(), opened, steps: result.steps.length, fallback: true, reason: "door_not_needed" };
    }
    if (result.status === "completed") {
      return { answer: result.answer, route: route(), opened, steps: result.steps.length, fallback: false };
    }
    if (result.status === "needs_clarification") {
      // A question is a reply with a question in it, so the question is the answer.
      return { answer: result.question, route: route(), opened, steps: result.steps.length, fallback: false };
    }
    if (result.status === "needs_confirmation") {
      // A write stopped at its card. The caller owns the card, so it takes the turn back with the
      // family recorded rather than printing a preview of its own.
      return { answer: "", route: route(), opened, steps: result.steps.length, fallback: true, reason: "needs_confirmation" };
    }
    return {
      answer: "",
      route: route(),
      opened,
      steps: result.steps.length,
      fallback: true,
      reason: result.status === "failed" ? result.reason : result.status,
    };
  } catch (error) {
    return {
      answer: "",
      route: route(),
      opened,
      steps: 0,
      fallback: true,
      reason: error instanceof Error ? error.message.slice(0, 120) : "door_threw",
    };
  }
}

/**
 * The tools the door has opened so far, and only those.
 *
 * The door itself is never in this list: it is added once, by `surface`, so a family can never open a
 * second door or duplicate the one already there.
 */
function toolsForFamilies(families: readonly string[]): AgentTool[] {
  const tools: AgentTool[] = [];
  const seen = new Set<string>();
  for (const family of families) {
    for (const tool of familySkillTools(family)) {
      if (tool.name === CHAT_DOOR_TOOL || seen.has(tool.name)) continue;
      seen.add(tool.name);
      tools.push(tool);
    }
  }
  return tools;
}

/** Every family the door can open. Re-exported so a caller does not have to reach into skill_tools. */
export { doorFamilyNames };

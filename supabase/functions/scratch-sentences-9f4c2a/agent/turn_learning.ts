// What a staged turn still has to teach the product.
//
// A staged turn returns before the racing engine, so persistLearning never ran for it: no learned
// skill and no memory. The memory write is the account's one store (the same one every surface
// reads), not a second chat-memory layer.
//
// Each step runs on its own. One failing store never takes the other with it, and neither may fail
// the turn: the answer has already been delivered by the time this runs.

import { extractExplicitSkillLearningRequest, storeLearnedSkillCandidate } from "../../_shared/learned_skills.ts";
import { rememberTurn } from "../../_shared/account_memory.ts";
import { turnFeatureFor } from "./skill_tools.ts";

export interface StagedTurnLearningInput {
  supabase: any;
  userId: string;
  conversationId: string | null;
  featureKey: string;
  request: string;
  answer: string;
  /** The intent the router read from his message. Recorded on the memory row, nothing more. */
  intent: string;
  /** Which surface asked: app, telegram or site. Recorded on the memory this turn writes. */
  surface?: string;
  modelIdentifier?: string | null;
  providerType?: string | null;
  /** Where the answer came from, recorded on the memory row. */
  route?: string;
  /** Tests inject a store that throws to prove one failing store cannot take the other. */
  stores?: StagedTurnLearningStores;
}

export interface StagedTurnLearningStores {
  storeLearnedSkillCandidate: typeof storeLearnedSkillCandidate;
  rememberTurn: typeof rememberTurn;
}

const REAL_STORES: StagedTurnLearningStores = {
  storeLearnedSkillCandidate,
  rememberTurn,
};

export interface StagedTurnLearningResult {
  /** The steps that completed, in order. */
  ran: string[];
  /** The steps that threw, with the reason, so a store that is down is visible and not silent. */
  failed: { step: string; reason: string }[];
  /** The steps that had nothing to do, and why. Not failures. */
  skipped: { step: string; reason: string }[];
}

/** The four stores a staged turn owes. Never throws. */
export async function learnFromStagedTurn(input: StagedTurnLearningInput): Promise<StagedTurnLearningResult> {
  const result: StagedTurnLearningResult = { ran: [], failed: [], skipped: [] };
  const stores = input.stores ?? REAL_STORES;
  const request = String(input.request ?? "").trim();
  const answer = String(input.answer ?? "").trim();
  const route = input.route ?? "staged_loop";

  if (!input.userId || !request || !answer) {
    result.skipped.push({ step: "all", reason: "empty_turn" });
    return result;
  }

  const step = async (name: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
      result.ran.push(name);
    } catch (error) {
      result.failed.push({ step: name, reason: String(error instanceof Error ? error.message : error).slice(0, 200) });
    }
  };

  // 1. An explicit "save this as a skill" in the conversation.
  const explicit = extractExplicitSkillLearningRequest(request, answer);
  if (!explicit) {
    result.skipped.push({ step: "learned_skill", reason: "not_asked" });
  } else {
    await step("learned_skill", async () => {
      await stores.storeLearnedSkillCandidate({
        supabase: input.supabase,
        userId: input.userId,
        ...explicit,
        sourceKind: "conversation",
        sourceRef: input.conversationId,
        confidence: 0.9,
      });
    });
  }

  // 2. The account's one memory, the same store every surface reads.
  await step("account_memory", async () => {
    await stores.rememberTurn(input.supabase, {
      userId: input.userId,
      request,
      answer,
      surface: input.surface ?? "app",
      conversationId: input.conversationId,
      // A staged turn is an agent turn: it ran a loop to get its answer, so the request
      // is worth one task line even when the person's words were not a personal fact.
      didWork: true,
      // One derivation for both sides: what this turn is tagged with is what the read will look for.
      feature: turnFeatureFor(request),
      // A staged turn is only remembered when it finished: an answer is the outcome the task line claims.
      completed: Boolean(answer && answer.trim()),
    });
  });

  return result;
}

// What a staged turn still has to teach the product.
//
// A staged turn returns before the racing engine, so persistLearning never ran for it: no learned
// skill, no quick reply, no memory, no semantic cache entry. The memory write is the account's one
// store (the same one every surface reads), not a second chat-memory layer. Losing the cache is the expensive one - every repeated question costs a model call twice -
// and losing the other two is a quiet regression: the account stops getting better at him and
// nobody notices for a month.
//
// Each step runs on its own. One failing store never takes the other three with it, and none of
// them may fail the turn: the answer has already been delivered by the time this runs.

import { extractExplicitSkillLearningRequest, storeLearnedSkillCandidate } from "../../_shared/learned_skills.ts";
import { lookupSemanticCache, storeSemanticCache } from "../../_shared/semantic_cache.ts";
import { storeQuickReply } from "../../_shared/quick_replies_cache.ts";
import { rememberTurn } from "../../_shared/account_memory.ts";
import { turnFeatureFor } from "./skill_tools.ts";

export interface StagedTurnLearningInput {
  supabase: any;
  userId: string;
  conversationId: string | null;
  featureKey: string;
  request: string;
  answer: string;
  /** The intent the router read from his message: only a chat turn feeds quick replies. */
  intent: string;
  /** Which surface asked: app, telegram or site. Recorded on the memory this turn writes. */
  surface?: string;
  embedding?: number[] | null;
  modelIdentifier?: string | null;
  providerType?: string | null;
  /** Where the answer came from, recorded on the cache and memory rows. */
  route?: string;
  /** Tests inject a store that throws to prove one failing store cannot take the other three. */
  stores?: StagedTurnLearningStores;
}

export interface StagedTurnLearningStores {
  storeLearnedSkillCandidate: typeof storeLearnedSkillCandidate;
  storeQuickReply: typeof storeQuickReply;
  rememberTurn: typeof rememberTurn;
  lookupSemanticCache: typeof lookupSemanticCache;
  storeSemanticCache: typeof storeSemanticCache;
}

const REAL_STORES: StagedTurnLearningStores = {
  storeLearnedSkillCandidate,
  storeQuickReply,
  rememberTurn,
  lookupSemanticCache,
  storeSemanticCache,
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

  // 2. Quick replies, for a chat turn only.
  if (input.intent !== "chat") {
    result.skipped.push({ step: "quick_reply", reason: `intent_${input.intent || "unknown"}` });
  } else {
    await step("quick_reply", async () => {
      await stores.storeQuickReply(input.supabase, input.userId, request, answer);
    });
  }

  // 3. The account's one memory, the same store every surface reads.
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

  // 4. The semantic cache. The lookup is here for its two hashes, not for a hit: the answer is
  //    already written. Without an embedding the store is a no-op, which is why this step reports
  //    that it was skipped rather than pretending it cached anything.
  await step("semantic_cache", async () => {
    const lookup = await stores.lookupSemanticCache({
      supabase: input.supabase,
      featureKey: input.featureKey,
      userMessage: request,
      routingMode: "auto",
      embedding: input.embedding ?? null,
    });
    const embedding = input.embedding ?? lookup.embedding ?? null;
    if (!lookup.promptHash || !embedding) {
      result.skipped.push({ step: "semantic_cache", reason: "no_hash_or_embedding" });
      return;
    }
    await stores.storeSemanticCache({
      supabase: input.supabase,
      featureKey: input.featureKey,
      userMessage: request,
      responseText: answer,
      promptHash: lookup.promptHash,
      contextHash: lookup.contextHash,
      embedding,
      modelIdentifier: input.modelIdentifier ?? null,
      providerType: input.providerType ?? null,
      routingGroup: route,
      metadata: { route },
    });
  });

  return result;
}

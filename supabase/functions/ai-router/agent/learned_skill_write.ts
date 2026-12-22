// Where a teaching becomes a skill, and where the turn says so.
//
// Both halves were unguarded on 22 Dec: the reviewer deleted the `if (learnedSkillSaved)` guard and
// every turn claimed «اتحفظت» with nothing stored, and deleted `status: "active"` from the two call
// sites in index.ts and every taught skill went back to being a draft nothing reads - 1714/0 both
// times, because nothing tested either. The guard and the status live here now, once, with tests that
// fail when either is removed; index.ts only calls in.
//
// The line is the store's own result, written by the code and not asked of the model: a model cannot
// confirm a write it never saw.

import { extractExplicitSkillLearningRequest, storeLearnedSkillCandidate } from "../../_shared/learned_skills.ts";

/** The line a teaching turn owes when the skill was written. */
export const LEARNED_SKILL_SAVED_ACK = "اتحفظت، هعملها كده من دلوقتي.";

export interface ExplicitTeachingInput {
  supabase: any;
  userId: string;
  conversationId: string | null;
  /** The words he typed. */
  request: string;
  /** The answer he was served. */
  answer: string;
}

/**
 * Writes the skill a turn asked for, and returns its id.
 *
 * Null means the turn taught nothing (no explicit request, or a store that refused): the caller must
 * not promise anything on null. An explicit teaching is his own approval - there is one person here
 * and no review screen - so the row is written `active`, which is the only status retrieval reads.
 */
export async function saveExplicitTeaching(input: ExplicitTeachingInput): Promise<string | null> {
  const explicit = extractExplicitSkillLearningRequest(input.request, input.answer);
  if (!explicit) return null;
  return await storeLearnedSkillCandidate({
    supabase: input.supabase,
    userId: input.userId,
    ...explicit,
    sourceKind: "conversation",
    sourceRef: input.conversationId,
    confidence: 0.9,
    status: "active",
  });
}

/**
 * The reply he reads: the model's answer, plus the acknowledgement only when a skill was stored.
 *
 * `savedId` is the store's result, so the guard cannot be lost at a call site: a null id returns the
 * answer untouched, whatever the caller asks for. When there is an id the stored row is updated with
 * the served text, so what he reads is what the conversation keeps.
 */
export async function serveTeachingAck(
  supabase: any,
  messageId: string | null,
  content: string,
  savedId: string | null,
): Promise<string> {
  if (!savedId) return content;
  const served = `${content}\n\n${LEARNED_SKILL_SAVED_ACK}`;
  if (!messageId) return served;
  const { error } = await supabase.from("suly_messages").update({ content: served }).eq("id", messageId);
  if (error) console.error("Could not store the teaching acknowledgement:", error?.message ?? error);
  return served;
}

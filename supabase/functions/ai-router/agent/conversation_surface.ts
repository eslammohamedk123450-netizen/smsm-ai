// supabase/functions/ai-router/agent/conversation_surface.ts
//
// Whether this turn keeps the tool surface open.
//
// A follow-up is not a new topic. The previous rule required the follow-up to open with one of
// seventeen words («طيب», «المفروض», «لسه», «كمان», «كمل», «شوفي كده» ...) before it inherited the
// last turn's tools. Measured on the sentences a person actually sends after reading a mailbox:
//
//   «ومين اللي بعت التاني؟»          needsToolWork false, no family word, no continuation word
//   «ومين اللي بعته؟»                the same
//   «افتح الأول»                     the same
//   «قولي هو قال ايه في التاني»      the same
//
// So the first question of a mail conversation entered the loop and read the mailbox, and the second
// was answered by plain chat, which has no tools at all. That is the original complaint - a plausible
// sentence about his mail with no tool step behind it - one message later.
//
// The rule is the conversation now, not the sentence: if either of the two previous turns needed
// work, this one keeps the surface. What that costs is a model call on a message that follows a
// tool-using turn and turns out not to need tools, which the loop already answers; what it buys is
// that a follow-up can never be answered by a machine with no tools in it.

import { needsToolWork } from "../../_shared/tool_need.ts";
import { floorFamilies } from "./skill_tools.ts";

/** Whether a message asks for work a skill, a file or a connector has to do, by either list. */
export function needsWork(text: string): boolean {
  return needsToolWork(text) || floorFamilies(text).length > 0;
}

/**
 * Whether the tool loop runs for this message.
 *
 * `previous` is the person's own earlier messages in this conversation, oldest first. Only the last
 * two are read: a conversation that used tools a while ago is not a conversation about them now.
 */
export function keepsToolSurface(latest: string, previous: readonly string[] = []): boolean {
  if (needsWork(latest)) return true;
  return previous.slice(-2).some((earlier) => needsWork(earlier));
}

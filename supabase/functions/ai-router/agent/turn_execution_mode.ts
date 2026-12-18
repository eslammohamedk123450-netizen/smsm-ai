// supabase/functions/ai-router/agent/turn_execution_mode.ts
//
// The turn's execution path, decided from the conversation instead of from flags computed beside it.
//
// handleRequest cannot be imported by a test: it calls Deno.serve at load and needs a client, a user
// and a model. So the decision lived in fifteen lines inside it and the only way to test it was to
// mirror those lines, which is a test that passes whatever the real one says.
//
// What makes this worth moving as one piece rather than two: the inputs are the part that goes wrong.
// needsSkillWork is four sources collapsed into one boolean - needsToolWork, floorFamilies,
// isShortContinuation, and the same two over the previous user messages - and a test that receives
// that boolean already computed is testing resolveRequestExecutionMode, which is imported and has its
// own tests. The connector flag is the other one: it decides on the follow-ups, not on the sentence
// that names the app, and that is a property of the conversation.
//
// Nothing here is new logic. Every expression is the one that ran in index.ts, in the same order.
import { needsToolWork } from "../../_shared/tool_need.ts";
import { stripVoiceMarker } from "../../_shared/voice_marker.ts";
import { wantsVoice } from "../../_shared/voice_request.ts";
import { floorFamilies } from "./skill_tools.ts";
import { resolveRequestExecutionMode, type ClassifiedIntent, type ExecutionMode, type RequestedExecutionMode } from "../execution_mode.ts";

/** A short follow-up in a thread that was already about a service stays in that thread. */
export function isShortContinuation(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 8) return false;
  return /(?:^|\s)(?:طيب|المفروض|لسه|لسة|كمان|وكمان|كمل|كمّل|وبعدين|شوفي كده|شوف كده|ايوه|أيوه|جرّب|جرب|وبعد|وبعدين)(?:\s|$)/u.test(clean)
    || /(?:^|\s)(?:المستوضع|المستودع|الريبو)(?:\s|$)/u.test(clean);
}

export interface TurnExecutionModeInput {
  requestedMode?: RequestedExecutionMode;
  chatWorkCall: boolean;
  plainChat: boolean;
  internalBrainCall: boolean;
  intent: ClassifiedIntent;
  hasConnectorRequest: boolean;
  hasAttachments: boolean;
  latestUserMessage: string;
  previousUserMessages: readonly string[];
}

/**
 * The path this turn runs on.
 *
 * A caller who asks for chat gets chat; a handed-off work turn and an internal brain call keep the
 * agent path; and "auto" is a request for the router to decide, which is a decision, not a chat.
 */
export function chooseTurnExecutionMode(input: TurnExecutionModeInput): ExecutionMode {
  const requestedExecutionMode = input.requestedMode;
  if (input.chatWorkCall) return "agent";
  if (input.plainChat && !input.internalBrainCall && requestedExecutionMode === "chat") return "chat";
  const message = stripVoiceMarker(input.latestUserMessage);
  return resolveRequestExecutionMode({
    requestedMode: requestedExecutionMode,
    intent: input.intent,
    hasConnectorRequest: input.hasConnectorRequest,
    hasAttachments: input.hasAttachments,
    internalBrainCall: input.internalBrainCall,
    needsSkillWork: needsToolWork(message)
      || floorFamilies(message).length > 0
      || (isShortContinuation(message)
        && input.previousUserMessages.slice(-2).some((previous) =>
          needsToolWork(stripVoiceMarker(previous)) || floorFamilies(stripVoiceMarker(previous)).length > 0)),
    voiceRequest: wantsVoice(input.latestUserMessage),
  });
}

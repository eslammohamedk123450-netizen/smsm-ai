/**
 * A turn with no conversation is not a turn a person had, so the site door does not answer it.
 *
 * Until now this door read `body.conversation_id ?? null` and passed it on. That null went two
 * ways: into `minimal_chat`, which answered it and wrote the request row with no conversation, and
 * into `ai-router`, which accepts a missing conversation (index.ts:1105) and only validates one
 * when it is there (index.ts:1182). So a request could reach a model, cost credits and be recorded
 * with nothing tying it to a conversation - and, once a request with no conversation stopped
 * counting against the allowance, could do it without ever being counted.
 *
 * The page already creates the account's conversation before it sends (`resolveThread` in
 * marketing/solina/chat/index.html), so a real browser turn always carries one. A turn without one
 * is a caller that skipped that step. It gets a sentence the page can show, not a silent free turn.
 *
 * The id is checked as a UUID here as well, because the direct path never looked at its shape:
 * a malformed id would have been written into suly_messages as a conversation that cannot exist.
 */

export const SITE_NO_CONVERSATION_SENTENCE =
  "مش لاقي محادثتك. اعمل تحديث للصفحة وجرّب تاني.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** True when this turn names no conversation, or names something that is not one. */
export function turnHasNoConversation(body: { conversation_id?: unknown }): boolean {
  const id = body.conversation_id;
  return typeof id !== "string" || !UUID.test(id);
}

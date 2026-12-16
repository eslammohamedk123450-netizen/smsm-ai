// supabase/functions/_shared/plain_chat.ts
//
// The plain-chat fast path: answer first, and only do work when there is work.
//
// His instruction at 15 Dec 15:22: he does not have a chatbot he can talk to. The thing that talks to
// the person, that makes the person like it, is not working, and he named the mechanism himself -
// there is a filter that finds a word and changes the route of the sentence, or the understanding of
// it, before it reaches the model.
//
// So the default inverts. Today a message is decided before it is answered: two connector word
// matchers, an intent classifier, a chat-or-agent decision built from word lists, and a pre-route that
// can answer without the model at all. With this switch on, none of them run: the message reaches the
// model with the persona and the memory, and the answer comes back.
//
// Platform level, default ON. He said it plainly at 15:29: we are in build phase, there are no users,
// nothing is in production use, so nothing is scoped to an account. The env var is the one-word kill
// switch, which is the part that matters when it goes wrong.
//
// A better "does this need work" matcher is a better version of the thing he asked us to delete, so
// there is no matcher here: there is a switch.

/**
 * Whether this turn takes the plain-chat path.
 *
 * On unless `S0LY_PLAIN_CHAT=off`. One word turns it off everywhere.
 */
export function plainChatEnabled(input: { env?: (key: string) => string | undefined } = {}): boolean {
  const env = input.env ?? ((key: string) => Deno.env.get(key));
  return String(env("S0LY_PLAIN_CHAT") ?? "").trim().toLowerCase() !== "off";
}

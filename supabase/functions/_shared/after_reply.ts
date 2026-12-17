// The order of the last two steps of a turn that hands work off.
//
// The reply is finished before the work is opened: the person has to have the answer before anything
// is queued behind it. And the acknowledgement is the words he already read, never a second line
// saying the same thing. Both are behaviour, so they live in a function that can be called with fakes
// instead of in the shape of one line inside the router.

export interface AfterReplyDecision {
  acknowledge: boolean;
}

/**
 * Finish the reply, then open the work. Resolves with whatever finishing returned.
 *
 * `heAlreadyReadTheAnswer` is true when the reply itself carried the acknowledgement - the model wrote
 * around the block, or the acknowledgement was already served. Then the handoff must not speak again.
 */
export async function afterReply<T>(
  finish: () => Promise<T>,
  handOff: (decision: AfterReplyDecision) => Promise<void>,
  heAlreadyReadTheAnswer: boolean,
): Promise<T> {
  const finished = await finish();
  await handOff({ acknowledge: heAlreadyReadTheAnswer !== true });
  return finished;
}

// The shape of one chat skill. Types and the two schema helpers only: this file is the contract the
// family modules are written against, so nobody edits it while they work.
//
// A skill answers inside the ordinary conversation instead of sending the customer to a tool page.
// 'model' skills are text-in, text-out jobs the model already running can do from the instruction;
// 'backend' skills forward to the function that already does the work, with the user's own
// Authorization, so metering and refunds stay there once.
export type ChatRunner = 'model' | 'backend';

export interface ChatToolSpec {
  /** How this skill runs. */
  runner: ChatRunner;
  /** The line the model reads to choose this skill, written for disambiguation, not as a label. */
  description: string;
  /** JSON-schema properties for the model's arguments. */
  props: Record<string, unknown>;
  /** Which of those properties are required. */
  required: string[];
  /** The price this skill charges on its own page: one key from the platform's action_prices. */
  priceKey: string;
  /** model only: the instruction this skill runs. */
  instruction?: string;
  /** model only: input length past which the skill refuses in words instead of cutting the text. */
  maxInput?: number;
  /** backend only: the function after /functions/v1/ that does the work and meters itself. */
  path?: string;
  /** backend only: the skill's arguments become that function's request body. `ref` is the suffixed
   *  client reference the layer passes; include it as client_ref when the function accepts one.
   *  `ctx.userText` is the customer's own message this turn, for a skill that must read the original
   *  words when the model's arguments do not carry them (the CV pair is pasted in one message). */
  body?: (args: Record<string, unknown>, ref?: string, ctx?: { userText?: string }) => unknown;
  /** backend only: the field of a 200 response that carries the answer, e.g. 'text' or 'result'. */
  textField?: string;
  /** backend only: the skill needs the file the customer attached to this message. The turn carries
   *  the bytes, so the dispatcher posts them as multipart instead of JSON; with no file attached the
   *  skill refuses in words and charges nothing. */
  input?: 'attachment';
  /** backend only: too slow to hold a chat turn. The turn hands it to a job and the conversation
   *  watches it (chat_jobs.ts). Only used when CHAT_JOBS_MODE is not 'off'. */
  job?: boolean;
}

export const obj = (props: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties: props,
  required,
});

export const str = (description: string) => ({ type: 'string', description });

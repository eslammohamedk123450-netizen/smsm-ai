/**
 * The last thing that happens to a reply, on every door.
 *
 * These guards used to live in the Telegram handler, so a turn from any other door - the app, the
 * site chat - reached the person without them: she could introduce herself unasked, and she could
 * tell him he said something he never said. A rule that one door enforces is not a rule, it is a
 * property of that door.
 *
 * So they live here, in one function that takes a reply and a little context and returns a reply.
 * The router calls it at the exit and every door passes through the router. This module imports
 * nothing from index.ts, which is the point: a test can drive it with real text, so "every door
 * inherits the guards" is measured instead of asserted against the source.
 *
 * The order is the order the channel already used, and it matters:
 *   1. a sentence that narrates our machinery comes out (serveAnswer)
 *   2. a greeting is answered with a greeting, not a brief (keepGreetingWarm)
 *   3. a claim about what he said, when his own words do not carry it (stripUnsupportedAttribution)
 *   4. an introduction he did not ask for (stripUnsolicitedIdentity)
 *   5. a link that is not ours (stripForeignLinks)
 *   6. a load excuse on a turn that worked (guardLoadExcuse)
 */
import { guardLoadExcuse } from "../_shared/plumbing.ts";
import { serveAnswer } from "../_shared/served_answer.ts";
import { keepGreetingWarm } from "../_shared/greeting_guard.ts";
import { stripUnsolicitedIdentity } from "../_shared/identity_guard.ts";
import { stripUnsupportedAttribution } from "../_shared/attribution_guard.ts";
import { stripForeignLinks } from "../_shared/outbound_links.ts";

/**
 * Which door the reply is leaving through.
 *
 * Nothing differs by door today, and that is the point: the same person is on the other end whichever
 * door she answers on. It is carried so a test can prove the answers are identical rather than trust
 * that they are, and so a guard that ever genuinely needs the door has one place to read it.
 */
export type ReplyDoor = "telegram" | "site" | "app" | "other";

export interface ReplyContext {
  /** What he wrote this turn. The guards read it to tell an unasked introduction from an answer. */
  hisMessage?: string;
  /** What he wrote this turn and recently, for the attribution guard. */
  hisWords?: string;
  /** A turn with a completed read behind it keeps its answer; only the narration comes out. */
  readWorked?: boolean;
  /** Hosts that are ours, so a link to a file he asked for is not a foreign link. */
  storageHosts?: string[];
  /** The door the reply leaves through. */
  door?: ReplyDoor;
}

/**
 * The reply a person reads.
 *
 * Pure: same text and same context in, same text out. Every caller passes through here, so a new door
 * cannot arrive with an answer that skipped the guards.
 */
export function finalizeReply(text: string, ctx: ReplyContext = {}): string {
  const hisMessage = ctx.hisMessage ?? "";
  // A caller that knows the recent conversation passes it; a caller that knows only this turn passes
  // nothing, and the guard then checks the attribution against this turn alone, which clips more.
  const hisWords = ctx.hisWords ?? hisMessage;
  const prepared = serveAnswer(text, { readWorked: ctx.readWorked ?? false });
  const guarded = stripUnsolicitedIdentity(
    stripUnsupportedAttribution(keepGreetingWarm(prepared, hisMessage), hisWords),
    hisMessage,
  );
  return guardLoadExcuse(stripForeignLinks(guarded, ctx.storageHosts ?? []));
}

/**
 * The gate a streamed answer passes through, one sentence at a time.
 *
 * The JSON exit can finalise a whole answer because it has a whole answer. A token stream does not:
 * by the time the text is complete the person has already read it, and the guard cannot un-send a
 * chunk. So the opening is held until the first sentence is decidable, and from then on each sentence
 * is finalised before it is released - which is the same unit every step in finalizeReply works on
 * (serveAnswer drops a sentence, the attribution and identity guards drop a sentence, a greeting is
 * replaced whole).
 *
 * A sentence that never ends cannot hold the stream forever, so past `maxHold` characters the buffer
 * is released finalised. That cap is a safety net, not a budget.
 */
export interface SentenceGate {
  /** Feed a delta. What comes back is what may be painted now, and may be empty. */
  push(text: string): { emitText: string };
  /** The stream is over: whatever is still held is finalised and returned. */
  finish(): { emitText: string };
}

const SENTENCE_END = [".", "؟", "?", "!", "…", "\n"];

export function createSentenceGate(ctx: ReplyContext = {}, options: { maxHold?: number } = {}): SentenceGate {
  const maxHold = Math.max(80, Number(options.maxHold) || 400);
  let buffer = "";
  const finalise = (text: string) => (text ? finalizeReply(text, ctx) : "");
  return {
    push(text: string) {
      if (!text) return { emitText: "" };
      buffer += text;
      let boundary = -1;
      for (const mark of SENTENCE_END) boundary = Math.max(boundary, buffer.lastIndexOf(mark));
      if (boundary >= 0) {
        // The space after a full stop belongs to the sentence that ends there: a guard may trim the
        // text it returns, and a stream that drops the space between two sentences reads as one run-on.
        let gapEnd = boundary + 1;
        while (gapEnd < buffer.length && /\s/.test(buffer[gapEnd])) gapEnd += 1;
        const complete = buffer.slice(0, boundary + 1);
        const gap = buffer.slice(boundary + 1, gapEnd);
        buffer = buffer.slice(gapEnd);
        return { emitText: `${finalise(complete)}${gap}` };
      }
      if (buffer.length >= maxHold) {
        const held = buffer;
        buffer = "";
        return { emitText: finalise(held) };
      }
      return { emitText: "" };
    },
    finish() {
      const held = buffer;
      buffer = "";
      return { emitText: finalise(held) };
    },
  };
}

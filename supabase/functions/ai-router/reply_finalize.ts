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
 *   2. a refusal the turn's own facts do not carry is replaced by what is true
 *      (stripUnsupportedRefusalClaim)
 *   3. a greeting is answered with a greeting, not a brief (keepGreetingWarm)
 *   4. a claim about what he said, when his own words do not carry it (stripUnsupportedAttribution)
 *   5. an introduction he did not ask for (stripUnsolicitedIdentity)
 *   6. a link that is not ours (stripForeignLinks)
 *   7. a load excuse on a turn that worked (guardLoadExcuse)
 */
import { guardLoadExcuse } from "../_shared/plumbing.ts";
import { serveAnswer } from "../_shared/served_answer.ts";
import { keepGreetingWarm, readGreeting } from "../_shared/greeting_guard.ts";
import { stripUnsolicitedIdentity } from "../_shared/identity_guard.ts";
import { stripUnsupportedAttribution } from "../_shared/attribution_guard.ts";
import { stripForeignLinks } from "../_shared/outbound_links.ts";
import { stripUnsupportedRefusalClaim, type RefusalFacts } from "../_shared/refusal_claim_guard.ts";
import { sentenceForCode } from "../_shared/turn_failure.ts";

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
  /**
   * Which warm line a greeting gets. Defaults to a hash of the reply text, which is the same on every
   * path for the same turn - the clock is not, and that alone made a streamed greeting differ from the
   * JSON one.
   */
  seed?: number;
  /**
   * The guards that already fired in this turn.
   *
   * A guard that fires once must not fire again: the sentence gate finalises a streamed answer one
   * sentence at a time, and without this the greeting guard saw the second sentence of a greeting turn
   * as a fresh greeting and replaced it with another one - two greetings back to back, and a streamed
   * answer that did not equal the JSON answer. The gate shares one set across every sentence.
   */
  appliedGuards?: Set<ReplyGuard>;
  /** Set once the stream has entered a sources block: those links are ours, and are not foreign. */
  inSourcesBlock?: boolean;
  /**
   * What this turn actually refused, and how many tool calls came back as errors.
   *
   * Absent or null means the caller cannot say, and the guard then leaves the reply alone: an unknown
   * fact is not a denial. Measured 19 Dec, two turns said «البحث اترفض» with `refused: []` and no tool
   * call behind them - the sentence was the model's own.
   */
  refusal?: RefusalFacts | null;
  /**
   * One sentence of a streamed answer, not the answer.
   *
   * The sentence gate finalises sentence by sentence, and a sentence the guards remove is a sentence
   * that is not painted - that is the design. The empty-reply backstop belongs to the whole answer, so
   * it is skipped here and the gate applies it once, at the end, if nothing was ever painted.
   */
  partial?: boolean;
}

/**
 * A stable number for a piece of text.
 *
 * keepGreetingWarm picks one of two warm lines per greeting, and with no seed it picks by the clock -
 * so the same turn finalised twice, once for a stream and once for a JSON answer, came back with two
 * different greetings. The reply text is the same on both paths, so it is the seed: one turn, one
 * line, and a different line for the next reply.
 */
function seedOf(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

/** The guards, by the name the set above remembers them by. */
export type ReplyGuard = "serving" | "refusal" | "greeting" | "attribution" | "identity" | "links" | "loadExcuse";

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
  const applied = ctx.appliedGuards ?? new Set<ReplyGuard>();
  // One guard, once per turn. A guard that changed the text is remembered, and a later sentence - or a
  // later call from the same gate - runs the rest of the chain without it.
  const step = (guard: ReplyGuard, input: string, run: (text: string) => string): string => {
    if (applied.has(guard)) return input;
    const output = run(input);
    if (output !== input) applied.add(guard);
    return output;
  };
  let out = text;
  out = step("serving", out, (t) => serveAnswer(t, { readWorked: ctx.readWorked ?? false }));
  out = step("refusal", out, (t) => stripUnsupportedRefusalClaim(t, ctx.refusal ?? null));
  out = step("greeting", out, (t) => keepGreetingWarm(t, hisMessage, undefined, ctx.seed ?? seedOf(text)));
  out = step("attribution", out, (t) => stripUnsupportedAttribution(t, hisWords));
  out = step("identity", out, (t) => stripUnsolicitedIdentity(t, hisMessage));
  // A streamed answer is finalised one sentence at a time, so a source line arrives with no
  // «المصادر:» header in front of it: measured 19 Dec, the whole-text guard keeps the block and the
  // sentence gate still stripped every link in it, which is why v598's fix changed nothing live. Inside
  // the block the links are ours; before it they are still taken.
  if (!ctx.inSourcesBlock) out = step("links", out, (t) => stripForeignLinks(t, ctx.storageHosts ?? []));
  out = step("loadExcuse", out, (t) => guardLoadExcuse(t));
  // No guard may leave the person with nothing. A guard that removed every sentence answered the turn
  // with silence, and silence reads worse than a wrong sentence. Measured 20 Dec on v603 and on v605
  // alike: the reply «إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح» - a person quoting the model's own
  // words back to correct them - is one sentence, the attribution guard removed it, and the person who
  // caught the mistake got no reply at all. The exit's own failure sentence is what he reads instead.
  if (!ctx.partial && out.trim().length === 0 && text.trim().length > 0) return sentenceForCode("no_eligible_model");
  return out;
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
  // A space that arrives after a sentence was released belongs to the seam between the two sentences,
  // not to the next one: the guards trim what they return, so a leading space handed to them is lost
  // and «صباح النور.» + «آخر إيميل» reads as one run-on.
  let pendingGap = "";
  const applied: Set<ReplyGuard> = ctx.appliedGuards ?? new Set<ReplyGuard>();
  const shared: ReplyContext = { ...ctx, appliedGuards: applied };
  let inSourcesBlock = false;
  const finalise = (text: string) => (text ? finalizeReply(text, { ...shared, inSourcesBlock, partial: true }) : "");
  // How much of the answer has been painted, and whether any text arrived at all: the gate is the only
  // place that knows both, and a stream that painted nothing is the same defect as an empty JSON reply.
  let painted = 0;
  let received = false;
  // A greeting turn is held whole. The greeting guard answers a greeting by replacing the answer with
  // one warm line - a decision about the answer, not about a sentence - so a gate that released the
  // first sentence and then replaced the second would send two greetings, and a different answer from
  // the JSON door. Greeting turns are one or two lines, so holding them costs nothing anyone can feel.
  const holdWhole = readGreeting(ctx.hisMessage ?? "").isGreeting;
  const pushInner = (text: string): { emitText: string } => {
      if (!text) return { emitText: "" };
      received = true;
      if (pendingGap) {
        // Peel the whitespace off the front and paint it now, so the two sentences stay separated.
        const gap = /^\s+/.exec(text)?.[0] ?? "";
        if (gap) {
          text = text.slice(gap.length);
          pendingGap = "";
          if (!text) return { emitText: gap };
          const rest = pushInner(text);
          return { emitText: gap + rest.emitText };
        }
        pendingGap = "";
      }
      buffer += text;
      // The block header may arrive in the same chunk as the first source line or in the one before it.
      if (!inSourcesBlock && buffer.includes("المصادر:")) inSourcesBlock = true;
      if (holdWhole) return { emitText: "" };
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
        // A comma the guard removed because it dangled at the end of a fragment is not dangling when
        // the answer continues: «أهلاً بيك،» + the next sentence is what the JSON door sends.
        const finalised = finalise(complete);
        // The guard drops a comma that dangles at the end of what it is given, because at the end of a
        // whole answer it does dangle. Mid-answer it does not: «أهلاً بيك، أنا سولينا مساعدتك» becomes
        // «أهلاً بيك» here and «أهلاً بيك،» on the JSON door, where the answer continues. So when
        // something was removed from a fragment that had an inner comma, the comma comes back.
        const comma = /[،,]\s*$/u.exec(complete)?.[0]?.trim() ?? "";
        const lostText = finalised.length < complete.length;
        const hadInnerComma = /[،,]\s+\S/u.test(complete);
        // A comma only rejoins something to something. When the guards removed the whole sentence there
        // is nothing for the comma to join, and painting it alone puts a mark in front of the person.
        const needsComma = finalised.length > 0 && (comma || hadInnerComma) && lostText && !/[،,]\s*$/u.test(finalised) && !/[.!؟?…]\s*$/u.test(finalised);
        const kept = needsComma ? `${finalised}${comma || "،"}` : finalised;
        // A sentence the guards removed leaves nothing to paint, and the space that followed it goes
        // with it: a leading space on the next sentence is the seam of a sentence nobody will read.
        if (!kept) return { emitText: "" };
        if (!buffer) pendingGap = "pending";
        return { emitText: `${kept}${gap}` };
      }
      if (buffer.length >= maxHold) {
        const held = buffer;
        buffer = "";
        return { emitText: finalise(held) };
      }
      return { emitText: "" };
  };
  const push = (text: string): { emitText: string } => {
    const result = pushInner(text);
    painted += result.emitText.length;
    return result;
  };
  return {
    push,
    finish() {
      pendingGap = "";
      const held = buffer;
      buffer = "";
      const result = finalise(held);
      painted += result.length;
      // Nothing was ever painted, so the person would read silence. Same sentence the JSON exit serves.
      if (received && painted === 0) return { emitText: sentenceForCode("no_eligible_model") };
      return { emitText: result };
    },
  };
}

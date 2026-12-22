/**
 * The smallest chat that answers him.
 *
 * The owner's words on 15 Dec: a chatbot is a model answering with instructions, and we
 * could not reach even that, because everything built around the model became a way to
 * fail. So a plain conversational turn on Telegram skips all of it: one model, one key,
 * one system message (the persona he approved), no router, no rotation, no fallback, no
 * memory, no guards.
 *
 * This is additive. agent.ts says plainly that a bot with its own prompt has stopped
 * being the same agent; that is still true, and this file is the deliberate exception he
 * asked for. Anything that is not a plain conversational turn, and any failure at all
 * inside this path, falls through to askAgent untouched.
 *
 * The one thing it reads for itself is a page: a message carrying a link is answered here from the
 * page behind it, through the router's own reader, so a link costs one fetch and one call instead of
 * a different voice after 24 seconds. link_turn.ts owns the page's shape and the note she answers from.
 */

import type { AgentAnswer, AgentDeps, AgentInput } from "./agent.ts";
import { detectEgyptIntent } from "../_shared/egypt_grounding.ts";
import { searchRowsFrom, sourcesLine } from "../_shared/sources_line.ts";
import type { FetchLike } from "./telegram_api.ts";
import { fingerprintAiRequest } from "../_shared/ai_request_idempotency.ts";
import { documentFactLine, documentOpeningLine, documentRest } from "../_shared/document_store.ts";
import { firstKeyedModel, laneModels, laneModelsWithKey } from "../_shared/model_lanes.ts";
import { enqueueMemoryJudgement, finishMemoryWrite, keepAlive, memoryBlockForTurn, memoryStore, rememberWhatMatters, type Judge, type TurnMemoryOutcome, writeTurnMemory } from "./minimal_memory.ts";
import { stampTurnMemory } from "../_shared/memory_stamp.ts";
import { buildThreadBlock, readRecentThreads } from "../_shared/thread_context.ts";
import { readPage, safeHttpUrl } from "../ai-router/skills/lib/web.ts";
import { carriesLink, firstLink, pageNote, type PageReading } from "./link_turn.ts";
import { DEFAULT_TURN_TIMEZONE, currentDateLine, todayIso } from "../_shared/current_date.ts";
import { gmailReadTool } from "../_shared/gmail_read.ts";
import { calendarReadTool } from "../_shared/calendar_read.ts";
import { driveReadTool } from "../_shared/drive_read.ts";
import { runComposioReadOnlyTask } from "../_shared/composio.ts";
import { ADDRESS_RULE, INTERNALS_RULE, RECORD_RECITE_RULE, STATE_CLAIM_RULE } from "../_shared/state_claim_rule.ts";
import { SOLINA_CHARACTER } from "../_shared/persona.ts";
import {
  chatWorkEnabled,
  readWorkBlock,
  workBlockInstruction,
  type ChatWorkOrder,
} from "../_shared/chat_work.ts";
import {
  directLoopEnabledForUser,
  directLoopEnabledForUserFromStore,
  resumeLineFor,
  runDirectLoop,
  type LoopCall,
  type LoopMessage,
} from "../_shared/direct_loop.ts";
import { directLoopTools, searchKeyResolver, workOpenTool } from "../_shared/direct_loop_tools.ts";
import { directSurfaceGaps } from "../_shared/direct_surface.ts";
import { type MemoryOutcome, writeMemoryThenPersist } from "../_shared/memory_write_order.ts";
import { documentsDeliveryTool } from "../_shared/documents_delivery.ts";
import {
  clearDirectResume,
  readDirectResume,
  recordDirectStep,
  writeDirectResume,
} from "../_shared/direct_loop_store.ts";
import { publishedDate } from "../_shared/egypt_grounding.ts";
import { priceDateSentence } from "../_shared/source_quality.ts";

/**
 * The persona he approved, character for character as the minimal-chat lane measured it
 * against his five messages. Do not edit it here: it is his text, and a change belongs
 * with him, not with a deploy.
 */


export const MINIMAL_CHAT_PERSONA = `${SOLINA_CHARACTER}

${STATE_CLAIM_RULE}\n\n${INTERNALS_RULE}\n\n${RECORD_RECITE_RULE}\n\n${ADDRESS_RULE}`;

/**
 * The chat model: gpt-6-luna through the owner's Gatia key (provider 9, gateai.online), which he
 * chose for chat on 11 Dec and which is reserved for Luna alone.
 *
 * Measured on 15 Dec at 18:06 on this exact path, same persona, same twelve-message history:
 * 1486 ms on the first call and 54-80 ms on four identical repeats of the same prompt, which is
 * the provider answering from cache rather than generating again - so the honest figure for a
 * new message is about 1.5 s, against deepseek's 4.5-12.6 s on the same five messages.
 */
export const MINIMAL_CHAT_PROVIDER_ID = 9;
export const MINIMAL_CHAT_MODEL = "gpt-6-luna";
/** The registry row this model is, so its attempts and its turns are readable by every lane. */
export const MINIMAL_CHAT_MODEL_ID = 32;
const MINIMAL_CHAT_TEMPERATURE = 0.7;
const MINIMAL_CHAT_MAX_TOKENS = 2048;
/**
 * The only bound on the direct call, and it is a safety net, not a budget.
 *
 * The owner's words on 15 Dec: «مين اللي قالك تحطي سقف؟» - the 4.5 s and 9 s caps were mine,
 * and they killed working calls (attempt row ded6e92f: aborted at 9003 ms with no provider
 * response at all). A working answer must never be cut by a number invented here, so this is
 * only high enough that a hung socket cannot hold a worker forever. It is not a latency target
 * and it must not be tuned down: the measurements that choose a model live in the bench, not in
 * this constant.
 */
export const MINIMAL_CHAT_TIMEOUT_MS = 60_000;
/**
 * The chain a direct turn is tried on, in order, one attempt each.
 *
 * A provider fault is not a bad request: on 15 Dec at 20:02 the luna gateway answered HTTP 502
 * with an HTML body after 224 ms while the same model had answered 1.1 s earlier. One attempt
 * meant that became a refusal in her voice. So the second step is a different provider, and only
 * a fatal error (a malformed request, an auth failure) stops the chain early.
 *
 * His decision of 15 Dec stands unchanged: the direct path is the only path. A failure is never
 * handed to the router, which answered a two-word message in 24 seconds and in a different voice.
 */
/**
 * What he reads when every attempt in the chain has been spent.
 *
 * His rule, 15 Dec: a person never hears a technical reason. No provider name, no code, no «502» -
 * that turns her into a robot describing machinery, and she is meant to be a friend. The numbers go
 * to the attempt log for the owner; what reaches him is one short human line in her own voice, the
 * same way she answers a fact she does not have.
 */
export const MINIMAL_CHAT_FAILURE_SENTENCE = "معلش، مش قادرة أرد دلوقتي. ابعت تاني بعد شوية؟";
const DEFAULT_ENDPOINT = "https://tokenharbor.ai/v1/chat/completions";

/**
 * How much of the conversation travels verbatim.
 *
 * Six turns, not twelve. Every message pays for the window, and the older half was mostly his own
 * short lines and her answers to them; the durable facts in them are already written into the
 * account's memory, which is the block that survives the window sliding. What the window cannot
 * carry is kept as a digest of his own words, below, so the thread keeps its subject.
 */
const HISTORY_LIMIT = 6;

/** How much of the dropped conversation is kept as his own words, and how much of each. */
const HISTORY_DIGEST_TURNS = 4;
const HISTORY_DIGEST_CHARS = 60;

/**
 * How the turn is classified, and by whom.
 *
 * The owner's rule, stated twice on 15 Dec: a decision must not be taken from a word. This file
 * used to carry a list of work verbs matched with includes(), so «عايز أتكلم معاك شوية» went to
 * the router because «كلم» sits inside «أتكلم», and any message over 400 characters was treated
 * as work. Both are gone. The only question asked now is the one the model can answer, and it is
 * asked of the same model, in a four-token call, before the answer is built.
 */
/**
 * TEMPORARY, and it is expected to be deleted.
 *
 * The classifier is one of the extra calls per request the owner has said he cannot carry while he is
 * giving free quotas, so this call is going, not growing. When it goes, the decision it makes here -
 * a live fact is not a chat turn - has to move into the loop, where the model already decides what to
 * do with the turn, and this sentence goes with the call. Nothing else should be added to it.
 */
export const TURN_CLASSIFIER_SYSTEM =
  `صنّف رسالة واحدة. اكتب TOOL لو الإجابة محتاجة حاجة مش موجودة عندك: معلومة حية أو بتتغير (سعر، أخبار النهاردة، نتيجة مباراة، مواعيد، حاجة حصلت الأيام اللي فاتت)، أو صفحة أو ملف أو حساب أو جهاز صاحبه، أو تنفيذ فعل (إرسال، حجز، شراء، دفع، مكالمة، تغيير إعداد، تذكير، حذف). واكتب CHAT لو تقدر تجاوب من الكلام ومن معرفة عامة مش بتتغير: تحية، رأي، فضفضة، شرح مفهوم، تعريف بالنفس، طلب إنك تتكلمي معاه. ولو الرسالة فيها لينك وهو عايز يعرف اللي فيه أو رأيك فيه، اكتب CHAT: الصفحة بتتقري هنا وبتتقرا ليك. اكتب TOOL لو طالب حاجة تانية غير قراءة الصفحة، زي إنك تبعت اللينك لحد أو تحجز منه. كلمة واحدة بس، من غير شرح.`;

/**
 * One part of a user turn. A plain chat turn is one text part, which is the same bytes the lane
 * measured; a turn carrying a picture adds the picture beside the words.
 */
export type MinimalChatPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/**
 * Where the work a reply hands off is opened.
 *
 * Passed in, never discovered. A caller that passes no door gets the persona and the memory and
 * nothing else, so a plain turn on that surface is exactly what it was, and no work can be opened
 * from it. The channel supplies it because starting work is a row, and the channel already holds the
 * client that writes one.
 */
export interface MinimalChatWorkDoor {
  handOff: (input: {
    userId: string;
    conversationId: string | null;
    userMessageId: string | null;
    order: ChatWorkOrder;
  }) => Promise<{ enqueued: boolean; jobId?: string; reason?: string }>;
}

export interface MinimalChatBody {
  model: string;
  messages: { role: "system" | "user" | "assistant"; content: string | MinimalChatPart[] }[];
  temperature: number;
  max_tokens: number;
  stream: boolean;
}

/**
 * The exact body the lane measured, with the persona as the only system message.
 *
 * `memoryBlock` is the account's memory when it has any, and it rides inside that one system
 * message, after the persona and before anything another lane appends: measured on the live
 * provider on 15 Dec, two system messages make the gateway keep the last and drop the first, which
 * deleted the persona (prompt_tokens 96 for a 1542-character persona, and «مين إنتي؟» came back
 * «أنا مساعد ذكاء اصطناعي»). With no memory the content is `MINIMAL_CHAT_PERSONA` itself.
 */
/**
 * The blocks a plain-chat turn carries, in the order the model reads them.
 *
 * Memory first, then the thread block: memory is what she knows about him, the thread block is where
 * he was last talking on another surface, and the rule that shapes this reply still rides after both
 * (see systemContentFor). Extracted so the order and the join are held by a test rather than by the
 * one call site - the same reason the sources line was extracted.
 */
export function composePromptBlock(memoryBlock?: string | null, threadBlock?: string | null): string | null {
  const parts = [memoryBlock, threadBlock]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join("\n\n") : null;
}

export function buildMinimalChatBody(
  input: AgentInput,
  memoryBlock?: string | null,
  workInstruction?: string | null,
  // The file facts are conditional on the branch: "silent" when his message already said what to do
  // with the file, so the reply is the acknowledgement and carries no name, no page count, no
  // description; "offer" when the file arrived with no words and the notes are the whole point.
  documentMode: "offer" | "silent" = "offer",
  digest?: string | null,
): MinimalChatBody {
  const history = input.history
    .filter((row) => row.content.trim().length > 0)
    .slice(-HISTORY_LIMIT)
    .map((row) => ({ role: row.role, content: row.content }));
  return {
    model: MINIMAL_CHAT_MODEL,
    messages: [
      { role: "system", content: systemContentFor(memoryBlock, workInstruction, digest) },
      ...history,
      { role: "user", content: userContentFor(input, documentMode) },
    ],
    temperature: MINIMAL_CHAT_TEMPERATURE,
    max_tokens: MINIMAL_CHAT_MAX_TOKENS,
    stream: false,
  };
}

/**
 * The one system message, built in one place and in one order: his persona character for character,
 * then the account's memory, then the work block instruction.
 *
 * The order is the point. The instruction is the rule that shapes this reply, so it is the last thing
 * she reads before his message; memory is what she knows and goes before it. Both ride inside this
 * single message because the gateway keeps only the last system message it is given - measured on the
 * live provider on 15 Dec: a 1542-character persona sent first came back with prompt_tokens 96 and
 * «مين إنتي؟» answered «أنا مساعد ذكاء اصطناعي».
 */
/**
 * What the window dropped, in his own words.
 *
 * Not a model-written summary: that would cost a call on every turn, which is the thing being saved.
 * This is the last few things he said before the window, each cut short, so the thread keeps its
 * subject when «كمّله» arrives about something that has scrolled out.
 */
export function historyDigestFor(
  rows: { role: string; content: string }[],
  limit = HISTORY_LIMIT,
): string {
  const older = rows.slice(0, Math.max(0, rows.length - limit));
  const his = older
    .filter((row) => row.role === "user")
    .map((row) => row.content.replace(/\s+/g, " ").trim())
    .filter((text) => text.length > 0)
    .slice(-HISTORY_DIGEST_TURNS);
  if (his.length === 0) return "";
  return [
    "قبل كده في نفس المحادثة (من كلامه، مختصر):",
    ...his.map((text) => `- ${text.length > HISTORY_DIGEST_CHARS ? `${text.slice(0, HISTORY_DIGEST_CHARS)}…` : text}`),
  ].join("\n");
}

function systemContentFor(
  memoryBlock?: string | null,
  workInstruction?: string | null,
  digest?: string | null,
): string {
  const block = typeof memoryBlock === "string" ? memoryBlock.trim() : "";
  const dropped = typeof digest === "string" ? digest.trim() : "";
  const work = typeof workInstruction === "string" ? workInstruction.trim() : "";
  // Both rules ride here, which is the one builder every path uses: the plain reply, the link turn and
  // the loop's opening prompt. Putting them anywhere else is how a rule ends up on one path and not
  // the other - which is exactly what happened on 16 Dec, when the narration rule was added to the
  // loop's prompt only and the plain path kept promising work it never did.
  return [MINIMAL_CHAT_PERSONA, block, dropped, work]
    .filter((part) => part.length > 0)
    .join("\n\n");
}


/**
 * What the model receives as his turn.
 *
 * A document is the text that was read from it, under the same heading the router path uses, so the
 * answer is grounded in the file and the two paths read the same thing. A picture is the picture: the
 * words go first as a text part and the image follows, which is the shape every OpenAI-compatible
 * vision endpoint accepts.
 */
export function userContentFor(
  input: AgentInput,
  documentMode: "offer" | "silent" = "offer",
): string | MinimalChatPart[] {
  const words = input.message.trim();
  if (input.media?.kind === "document") {
    const text = input.media.text.trim();
    if (text) {
      // A file arriving is not a request to read it. She is given its name, its size and its opening
      // lines, so she can say what it is and offer what to do with it, and he decides. The whole text
      // is kept under the handle in the same line, for the job that runs once he has chosen.
      const opening = documentOpeningLine({
        name: input.media.name,
        chars: text.length,
        totalChars: input.media.textTotalChars ?? null,
        text,
        pages: input.media.pages ?? null,
        pagesRead: input.media.pagesRead ?? null,
        samples: input.media.samples ?? [],
        documentId: input.media.documentId ?? null,
        fileId: input.media.fileId ?? null,
        truncated: input.media.truncated === true,
        silent: documentMode === "silent",
      });
      return words ? `${words}\n\n${opening}` : opening;
    }
    // No text came out of it. She is given the facts and speaks for herself: the file's name, that
    // nothing was read from it, and the reader's verdict. No sentence of ours is written for her.
    return documentFactLine(input.media.name, input.media.reason);
  }
  if (input.media?.kind === "photo") {
    return [
      { type: "text", text: words },
      { type: "image_url", image_url: { url: input.media.dataUrl } },
    ];
  }
  return input.message;
}

/**
 * Whether this turn may be answered on the direct path at all. These are structural facts about
 * the turn, not readings of his words: a stopped write, a voice turn, an explicit agent run and a
 * command are different kinds of turn. Everything else - including a request for work - is decided
 * by the model, not here.
 */
export function isDirectPathEligible(input: AgentInput): boolean {
  if (input.approval) return false;
  if (input.voiceTurn) return false;
  if (input.executionMode === "agent") return false;
  const text = input.message.trim();
  // A file's text lives in `media`, not in the message, so the words that matter are his own, and a
  // picture may arrive with no words at all. Nothing else may arrive empty.
  const carriesMedia = input.media?.kind === "document" || input.media?.kind === "photo";
  if (text.length === 0 && !carriesMedia) return false;
  if (text.startsWith("/")) return false;
  return true;
}

/**
 * The model's own answer to "does this need a tool", in one word.
 *
 * A refusal or a broken call is read as TOOL: the router is a working path, and sending a turn
 * that may need a tool to the conversational one is the mistake that makes a promise nothing
 * keeps. A four-token call costs a fraction of a second, and it is the only routing decision left.
 */
/** What the classifier decided, and what it cost: the row the slow reply is finally read against. */
export interface TurnClassifierReading {
  verdict: "TOOL" | "CHAT";
  /** The model's own word, or `http_500` / `threw: …` when there was no word to read. */
  raw: string;
  ms: number;
  model: string;
  chars: number;
}

export async function turnNeedsTools(
  fetchImpl: FetchLike,
  endpoint: string,
  key: string,
  message: string,
  // Every call reports itself, including the ones that fail: a verdict nobody can read is the reason
  // "the reply is slow" could not be split into its parts. Reporting never changes the verdict, and a
  // report that throws is swallowed - a reading may never cost the turn.
  onReading?: (reading: TurnClassifierReading) => void,
): Promise<boolean> {
  const startedAt = Date.now();
  const report = (verdict: "TOOL" | "CHAT", raw: string) => {
    try {
      onReading?.({ verdict, raw: raw.slice(0, 40), ms: Date.now() - startedAt, model: MINIMAL_CHAT_MODEL, chars: message.length });
    } catch {
      // a reading never costs the turn
    }
  };
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MINIMAL_CHAT_MODEL,
        messages: [
          { role: "system", content: TURN_CLASSIFIER_SYSTEM },
          { role: "user", content: message },
        ],
        temperature: 0,
        max_tokens: 4,
        stream: false,
      }),
    });
    if (!response.ok) {
      report("TOOL", `http_${response.status}`);
      return true;
    }
    const payload = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
    const text = String(payload.choices?.[0]?.message?.content ?? "").trim().toLowerCase();
    if (text.startsWith("chat")) {
      report("CHAT", text);
      return false;
    }
    if (text.startsWith("tool")) {
      report("TOOL", text);
      return true;
    }
    report("TOOL", text || "empty");
    return true;
  } catch (error) {
    report("TOOL", `threw: ${String((error as Error)?.message ?? error)}`);
    return true;
  }
}

/**
 * The classifier's own row, written once per turn.
 *
 * `tool_execution_logs` is where this project already keeps what a step cost, so the verdict, its
 * time, the model that gave it and the length of what it read land beside the answer gates and the
 * model attempts instead of in a log nobody can query. Nothing about the turn changes: same call,
 * same verdict, one row more.
 */
async function recordTurnClassifier(
  rest: RestContext,
  input: AgentInput,
  reading: TurnClassifierReading,
): Promise<void> {
  const failed = reading.raw.startsWith("http_") || reading.raw.startsWith("threw:") || reading.raw === "empty";
  const response = await rest.fetchImpl(`${rest.base}/rest/v1/tool_execution_logs`, {
    method: "POST",
    headers: restHeaders(rest.service, "return=minimal"),
    body: JSON.stringify({
      tool_name: "turn_classifier",
      args: JSON.stringify({ chars: reading.chars, model: reading.model }),
      result: JSON.stringify({ verdict: reading.verdict, raw: reading.raw }),
      status: failed ? "error" : "success",
      latency_ms: reading.ms,
      user_id: input.userId,
      created_at: new Date().toISOString(),
    }),
  });
  // A rejected row is said, not swallowed: the caller turns this into a failure row and a log line.
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`classifier row rejected: ${response.status} ${detail.slice(0, 200)}`);
  }
}

/**
 * The row that says a write failed.
 *
 * `suly_turn_failures` is where a turn's own failure belongs, so a classifier row that could not be
 * written leaves a row that names it instead of a silent zero. Written with the same client the turn
 * already holds; if this write fails too, the log line the caller already emitted is the record.
 */
async function recordTurnFailure(
  rest: RestContext,
  input: AgentInput,
  step: string,
  reason: string,
): Promise<void> {
  await rest.fetchImpl(`${rest.base}/rest/v1/suly_turn_failures`, {
    method: "POST",
    headers: restHeaders(rest.service, "return=minimal"),
    body: JSON.stringify({
      request_id: (input as { userMessageId?: string | null }).userMessageId ?? null,
      user_id: input.userId,
      conversation_id: input.conversationId ?? null,
      step,
      model_identifier: MINIMAL_CHAT_MODEL,
      reason: reason.slice(0, 200),
      detail: reason.slice(0, 500),
      created_at: new Date().toISOString(),
    }),
  });
}

/**
 * The question that decides whether this turn accepts the offer the last turn made.
 *
 * It is asked of the model, over the conversation, because "yes", "يلا" and "لخصه" are the same
 * answer and no list of words holds them. A refusal or a broken call is read as NO: opening work
 * nobody asked for spends his budget on a file he did not want summarised.
 */
export const OFFER_ACCEPTANCE_SYSTEM =
  `انت بتقرأ محادثة. الرد الأخير قبل رسالة المستخدم كان عرضًا عليه حاجة (زي تلخيص ملف). اكتب YES لو رسالة المستخدم دي موافقة على العرض، وNO لو هي حاجة تانية أو رفض. كلمة واحدة بس.`;

export async function readsAsAcceptance(
  fetchImpl: FetchLike,
  endpoint: string,
  key: string,
  offer: string,
  message: string,
): Promise<boolean> {
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MINIMAL_CHAT_MODEL,
        messages: [
          { role: "system", content: OFFER_ACCEPTANCE_SYSTEM },
          { role: "user", content: `العرض: ${offer}\n\nرسالة المستخدم: ${message}` },
        ],
        temperature: 0,
        max_tokens: 4,
        stream: false,
      }),
    });
    if (!response.ok) return false;
    const payload = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
    return String(payload.choices?.[0]?.message?.content ?? "").trim().toLowerCase().startsWith("yes");
  } catch {
    return false;
  }
}

/**
 * Whether his message already says what to do with the file he sent.
 *
 * The offer exists for the case where he said nothing: «لخص لي الكتاب» is an instruction, and asking
 * him again whether he wants it summarised is asking a person who already told you. The model reads
 * his words; nothing here matches them.
 */
export const FILE_INSTRUCTION_SYSTEM =
  `انت بتقرأ رسالة وصلت مع ملف. اكتب YES لو صاحب الرسالة بيقول هو عايز يعمل إيه في الملف: يلخصه، يذاكر منه، يستخرج حاجة منه، أو يسأل عن محتواه. واكتب NO لو الرسالة مجرد كلام مع الملف من غير طلب، زي إنه يبعته أو يسلم عليه. كلمة واحدة بس.`;

export async function readsFileInstruction(
  fetchImpl: FetchLike,
  endpoint: string,
  key: string,
  message: string,
): Promise<boolean> {
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MINIMAL_CHAT_MODEL,
        messages: [
          { role: "system", content: FILE_INSTRUCTION_SYSTEM },
          { role: "user", content: message },
        ],
        temperature: 0,
        max_tokens: 4,
        stream: false,
      }),
    });
    if (!response.ok) return false;
    const payload = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
    return String(payload.choices?.[0]?.message?.content ?? "").trim().toLowerCase().startsWith("yes");
  } catch {
    return false;
  }
}

/**
 * The body for a link turn: the measured body, plus one message with the page.
 *
 * `buildMinimalChatBody` is called unchanged, so the persona, the history, his message, the model
 * and the three numbers are exactly what a plain turn sends. The page is appended after his
 * message, which is the only difference, and it is one user message labelled as untrusted data.
 */
export function buildLinkChatBody(
  input: AgentInput,
  reading: PageReading,
  memoryBlock?: string | null,
  workInstruction?: string | null,
  digest?: string | null,
): MinimalChatBody {
  const body = buildMinimalChatBody(input, memoryBlock, workInstruction, "offer", digest);
  body.messages.push({ role: "user", content: pageNote(reading) });
  return body;
}

interface ActiveKeyRow {
  configured?: boolean;
  key_id?: string | null;
  api_key?: string | null;
}

async function resolveKey(
  deps: AgentDeps,
  fetchImpl: FetchLike,
  providerId: number = MINIMAL_CHAT_PROVIDER_ID,
  model: string = MINIMAL_CHAT_MODEL,
): Promise<{ key: string; endpoint: string } | null> {
  const url = deps.config.supabaseUrl;
  const service = deps.config.serviceRoleKey;
  if (!url || !service) return null;
  const headers = {
    apikey: service,
    Authorization: `Bearer ${service}`,
    "Content-Type": "application/json",
  };
  try {
    const keyResponse = await fetchImpl(
      `${url}/rest/v1/rpc/suly_service_get_active_provider_key`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          p_provider_id: providerId,
          p_model_identifier: model,
        }),
      },
    );
    if (!keyResponse.ok) return null;
    const rows = (await keyResponse.json()) as ActiveKeyRow[] | ActiveKeyRow;
    const row = Array.isArray(rows) ? rows[0] : rows;
    const key = typeof row?.api_key === "string" ? row.api_key : "";
    if (!key) return null;

    let endpoint = DEFAULT_ENDPOINT;
    const providerResponse = await fetchImpl(
      `${url}/rest/v1/ai_providers?id=eq.${providerId}&select=base_url`,
      { headers },
    );
    if (providerResponse.ok) {
      const providers = (await providerResponse.json()) as { base_url?: string }[];
      const base = providers[0]?.base_url?.trim();
      if (base) endpoint = `${base.replace(/\/+$/, "")}/chat/completions`;
    }
    return { key, endpoint };
  } catch {
    return null;
  }
}

/**
 * The page behind the link, or the reason there is none.
 *
 * The reader is the router's own (`readPage`): plain fetch first, Firecrawl only when a key is
 * configured and the plain read came back too thin, both bounded at 2 MB and 12k characters. One
 * reader, so a page read here and a page read there cannot disagree about what the page says.
 */
async function readLinkPage(text: string, fetchImpl: typeof fetch): Promise<PageReading | null> {
  const raw = firstLink(text);
  if (!raw) return null;
  const url = safeHttpUrl(raw);
  if (!url) return { ok: false, url: raw, reason: "page_address_not_allowed" };
  try {
    const page = await readPage(url, undefined, fetchImpl);
    if (!page.text.trim()) return { ok: false, url: raw, reason: "page_came_back_empty" };
    return { ok: true, url: raw, title: page.title, text: page.text, source: page.source, thin: page.thin };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, url: raw, reason: reason.slice(0, 120) };
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The app's own rule for the request id (agent.ts requestIdFor, repeated to avoid an import cycle). */
function requestIdFor(userMessageId: string | null): string {
  return userMessageId && UUID_PATTERN.test(userMessageId)
    ? userMessageId
    : crypto.randomUUID();
}

interface RestContext {
  base: string;
  service: string;
  fetchImpl: FetchLike;
}

function restHeaders(service: string, prefer?: string): Record<string, string> {
  return {
    apikey: service,
    Authorization: `Bearer ${service}`,
    "Content-Type": "application/json",
    ...(prefer ? { Prefer: prefer } : {}),
  };
}

/**
 * The turn's record, written the way the router writes it and before the answer is delivered.
 *
 * On 15 Dec the direct path answered «ازيك» and left nothing behind: no request row, no message
 * row, no model, no timing. A path that answers without a trace cannot be measured, and the next
 * turn's history is missing her own line. Claim, store her message, finish, record the event -
 * the same four writes the router makes.
 */
async function persistTurn(
  rest: RestContext,
  input: AgentInput,
  text: string,
  durationMs: number,
  page: Record<string, unknown> | null = null,
  /**
   * What the turn cost, on the row that is the turn.
   *
   * The reply's row is the only place a turn's cost belongs: it is the number that answers "what did
   * this message cost me", the account can read its own messages, and it is already the sum of every
   * call the loop made. Left off, a row says a reply happened and nothing about what it cost.
   */
  usage: { promptTokens?: number; completionTokens?: number } | null = null,
): Promise<void> {
  const requestId = requestIdFor(input.userMessageId);
  const fingerprint = await fingerprintAiRequest({
    conversationId: input.conversationId,
    userMessageId: input.userMessageId,
    messages: [
      ...input.history.map((row) => ({ role: row.role, content: row.content })),
      { role: "user" as const, content: input.message },
    ],
    mediaAssetIds: [],
    featureKey: "",
    routingMode: "auto",
    executionMode: input.executionMode ?? "auto",
    modelId: null,
    modelProfileKey: "auto",
    temperature: MINIMAL_CHAT_TEMPERATURE,
    maxTokens: MINIMAL_CHAT_MAX_TOKENS,
  });
  const claim = await rest.fetchImpl(`${rest.base}/rest/v1/rpc/suly_claim_ai_request`, {
    method: "POST",
    headers: restHeaders(rest.service),
    body: JSON.stringify({
      p_request_id: requestId,
      p_user_id: input.userId,
      p_conversation_id: input.conversationId,
      p_user_message_id: input.userMessageId,
      p_request_fingerprint: fingerprint,
    }),
  });
  if (!claim.ok) return;
  await rest.fetchImpl(`${rest.base}/rest/v1/suly_messages`, {
    method: "POST",
    headers: restHeaders(rest.service, "return=minimal"),
    body: JSON.stringify({
      conversation_id: input.conversationId,
      user_id: input.userId,
      role: "assistant",
      content: text,
      // Null when the provider said nothing, so a historical row reads "not recorded" rather than
      // zero. These are the turn's totals, never one call's.
      prompt_tokens: usage?.promptTokens ?? null,
      completion_tokens: usage?.completionTokens ?? null,
    }),
  });
  await rest.fetchImpl(`${rest.base}/rest/v1/rpc/suly_finish_ai_request`, {
    method: "POST",
    headers: restHeaders(rest.service),
    body: JSON.stringify({
      p_request_id: requestId,
      p_user_id: input.userId,
      p_status: "completed",
      p_response_message_id: null,
      p_response_text: text,
      p_response_metadata: {
        path: "minimal_chat",
        model: MINIMAL_CHAT_MODEL,
        duration_ms: durationMs,
        // A link turn says which page it answered from, so the next lane can tell a page read from
        // a page that was not read without guessing from the words.
        ...(page ?? {}),
      },
      p_error_code: null,
    }),
  });
  // The turn's row is no longer written here. It is opened at the door and closed in a finally, so a
  // turn that never reaches this point still leaves a row saying it started - see beginTurnRow.
}

/**
 * Why the direct call did not answer, written where a lane can read it. Without this the only
 * trace of a failed attempt was a slower turn and no explanation.
 */
/**
 * One row per memory judgement: what it was, which model answered it, and what it cost.
 *
 * Written straight to `ai_model_attempt_logs` rather than through the attempt RPC, because the RPC
 * predates the route and token columns and this row must carry all three. A failure here is a missing
 * row, never a broken turn.
 */
async function recordJudgement(
  rest: RestContext,
  input: AgentInput,
  model: { providerId: number; model: string; modelId: number },
  usage: { promptTokens: number; completionTokens: number; durationMs: number },
): Promise<void> {
  await rest.fetchImpl(`${rest.base}/rest/v1/ai_model_attempt_logs`, {
    method: "POST",
    headers: { ...restHeaders(rest.service), Prefer: "return=minimal" },
    body: JSON.stringify({
      model_id: model.modelId,
      model_name: model.model,
      provider_id: model.providerId,
      user_id: input.userId ?? null,
      attempt_status: "success",
      duration_ms: usage.durationMs,
      route: "memory_judgement",
      prompt_tokens: usage.promptTokens,
      completion_tokens: usage.completionTokens,
      created_at: new Date().toISOString(),
    }),
  });
}

/**
 * A row that fails to record is a fact nobody will read.
 *
 * `lost` is the state that tells the person his words were not kept, and the row that says so was
 * written under a `.catch(() => {})` - so the one record of a lost memory could itself vanish without
 * a line. Every attempt write on this path says why it failed now, with the code it was writing.
 */
function logAttemptFailure(code: string | null, error: unknown): void {
  console.warn(JSON.stringify({
    fn: "minimal_chat",
    event: "attempt_row_unrecorded",
    code,
    reason: error instanceof Error ? error.message : String(error),
  }));
}

export async function recordAttempt(
  rest: RestContext,
  input: AgentInput,
  status: "success" | "error" | "empty" | "queued",
  durationMs: number,
  code: string | null,
  reason: string | null,
  model: { model: string; modelId: number } = { model: MINIMAL_CHAT_MODEL, modelId: MINIMAL_CHAT_MODEL_ID },
  extra: {
    providerId?: number;
    promptTokens?: number;
    completionTokens?: number;
    requestText?: string | null;
    responseText?: string | null;
  } = {},
): Promise<void> {
  // The row says which route spoke, what was asked, what was answered, and how many tokens it took.
  // Without those the record could say a call happened and how long it lasted, and nothing about
  // what it cost or who it was - which is the blindness that made tonight's 402 unreadable.
  await rest.fetchImpl(`${rest.base}/rest/v1/rpc/record_ai_model_attempt`, {
    method: "POST",
    headers: restHeaders(rest.service),
    body: JSON.stringify({
      p_model_id: model.modelId,
      p_provider_id: extra.providerId ?? MINIMAL_CHAT_PROVIDER_ID,
      p_model_name: model.model,
      p_user_id: input.userId,
      p_status: status,
      p_duration_ms: durationMs,
      p_error_code: code,
      p_error_reason: reason ? reason.slice(0, 300) : null,
      p_route: "direct_path",
      p_prompt_tokens: extra.promptTokens ?? null,
      p_completion_tokens: extra.completionTokens ?? null,
      p_request_text: extra.requestText ? extra.requestText.slice(0, 4000) : null,
      p_response_text: extra.responseText ? extra.responseText.slice(0, 4000) : null,
      p_turn_id: input.userMessageId ?? null,
      p_user_message_id: input.userMessageId ?? null,
    }),
  });
}

/**
 * The whole minimal path. Null means "not this path": the caller then runs the router
 * exactly as before, so a provider outage, a missing key or a slow answer costs nothing
 * but the seconds already spent.
 */
/**
 * What the direct path did with this turn.
 *
 * `not_applicable` is the only outcome that may fall through to the router, and it means the
 * turn never reached the provider: not a plain chat message, no key to call with, or no
 * service credentials. `failed` means the turn was ours and the call did not answer - that one
 * is said out loud, because handing it to the router gave him 24 seconds and a different voice.
 */
export type MinimalChatOutcome =
  | { kind: "answered"; answer: AgentAnswer }
  // `status` is the door's terminal word for this turn: "empty" when the model answered with nothing,
  // "error" when the call itself did not. Kept apart because on 16 Dec they looked the same and the
  // first diagnosis of the night was wrong for exactly that reason.
  | { kind: "failed"; reason: string; status?: "empty" | "error" }
  | { kind: "not_applicable" };

type AttemptResult =
  // Undefined, not zero, when the provider said nothing about usage: a zero is a number we would
  // believe later, and "this turn was free" is a claim no missing field supports.
  | { ok: true; text: string; durationMs: number; promptTokens?: number; completionTokens?: number }
  | { ok: false; retry: boolean; code: string; reason: string; durationMs: number };

async function attemptOnce(
  fetchImpl: FetchLike,
  endpoint: string,
  key: string,
  body: MinimalChatBody,
): Promise<AttemptResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MINIMAL_CHAT_TIMEOUT_MS);
  const started = Date.now();
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const durationMs = Date.now() - started;
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      // A refusal is the provider's answer: asking again spends the same wall clock for the same
      // reply. Only a call that never answered is worth a second attempt.
      return {
        ok: false,
        retry: false,
        code: `provider_http_${response.status}`,
        reason: text || `the provider answered ${response.status}`,
        durationMs,
      };
    }
    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim().length === 0) {
      return {
        ok: false,
        retry: true,
        code: "empty_response",
        reason: "the provider returned no text",
        durationMs,
      };
    }
    // The provider's own count is what a cost is computed from, so it travels with the answer, and
    // it stays absent when the provider said nothing: the difference between "no number" and "zero"
    // is the difference between a row that says "not recorded" and a row that lies about being free.
    const count = (value: unknown): number | undefined => {
      const number = Number(value);
      if (value === undefined || value === null || !Number.isFinite(number)) return undefined;
      return Math.max(0, Math.trunc(number));
    };
    return {
      ok: true,
      text: content.trim(),
      durationMs,
      promptTokens: count(payload.usage?.prompt_tokens),
      completionTokens: count(payload.usage?.completion_tokens),
    };
  } catch (error) {
    const durationMs = Date.now() - started;
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      retry: true,
      code: /abort/i.test(reason) ? "model_timeout" : "provider_unreachable",
      reason,
      durationMs,
    };
  } finally {
    clearTimeout(timer);
  }
}


const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every way the direct path declines a turn writes one row that names the branch.
 *
 * The 18:58 turn on 15 Dec carried a PDF, produced no classifier call at all, and left nothing
 * behind that said which of the early returns had fired - so the question "did the key resolve or
 * was the turn ineligible" could not be answered from the database. A decline is silent by design
 * (the router is a working path), but it must never be invisible. `route` says direct_path and
 * `error_code` names the branch: not_eligible, no_key, classifier_tool, or provider_failed.
 *
 * The note is a convenience, never a condition: a turn must not fail because the note did.
 */
export type DeclineBranch =
  | "not_eligible"
  | "no_key"
  | "no_key_in_lane"
  | "lane_unavailable"
  | "key_missing"
  | "lane_empty"
  | "classifier_tool"
  | "provider_failed"
  | "loop_failed";

/**
 * The fields a decline row carries: the branch that closed the door, and the model that was actually
 * considered - null when no model was reached.
 *
 * Measured 22 Dec 07:05Z, `select model_identifier, count(*) from suly_message_model_log where
 * route='direct_path' group by 1` - 91 rows, every one of them `gpt-6-luna` (85 when the branch first
 * measured it at 05:31 EET) - because
 * `MINIMAL_CHAT_MODEL` was written here as a constant. So the rows could not say which model was
 * tried, and the two different causes - the lane read threw, or the chosen model's key did not
 * resolve - both wrote `no_key`. A row that names a model it did not ask is worse than a blank: it
 * is a fact that is not true.
 */
export function declineRowFields(branch: DeclineBranch, model: string | null, durationMs: number) {
  return {
    model_identifier: model,
    route: "direct_path",
    attempt_no: 1,
    duration_ms: Math.max(0, Math.round(durationMs)),
    attempt_status: "declined",
    error_code: branch,
  };
}

export type LaneFailure =
  | "not_eligible"
  | "lane_unavailable"
  | "lane_empty"
  | "no_key_in_lane"
  | "key_missing"
  | "classifier_tool"
  | "loop_failed"
  | "provider_failed";

export interface DeclineDecision {
  branch: DeclineBranch;
  model: string | null;
}

/**
 * What a lane failure writes.
 *
 * The branch and the model are decided here, once, and the call sites pass the whole decision
 * through. Measured 22 Dec: the branch was written at each of eight call sites by hand, and the model
 * was passed at exactly one of them - so a call site could name the wrong branch, or drop the model,
 * and nothing held it. The reviewer proved it by planting both: every test stayed green, because the
 * tests drove noteDecline and the choice lived at the call sites.
 *
 * Only `key_missing` names a model, because it is the only failure that happens after one was chosen.
 * A lane that could not be read, a lane with no key at all, a lane with no models: none of them asked
 * a model anything, and a row naming one would be a fact that is not true.
 */
export function declineForLaneFailure(failure: LaneFailure, chosenModel: string | null = null): DeclineDecision {
  return {
    branch: failure,
    model: failure === "key_missing" ? chosenModel : null,
  };
}

export async function noteDecline(
  deps: AgentDeps,
  fetchImpl: FetchLike,
  input: AgentInput,
  // `no_key_in_lane` is not `no_key`: the first says every model in the order has no key, the second
  // said the first model in the order had none and closed the path there. Measured 21 Dec.
  // `lane_unavailable` is neither: the lane could not be read at all. `key_missing` is the chosen
  // model's own key failing to resolve. Measured 22 Dec, when both still said `no_key`.
  decision: DeclineDecision,
  startedAt: number,
): Promise<void> {
  const branch = decision.branch;
  const model = decision.model;
  const asUuid = (value: unknown): string | null =>
    typeof value === "string" && UUID_SHAPE.test(value) ? value : null;
  try {
    const payload: Record<string, unknown> = {
      message_id: asUuid((input as { userMessageId?: string | null }).userMessageId),
      conversation_id: asUuid((input as { conversationId?: string | null }).conversationId),
      user_id: asUuid((input as { userId?: string | null }).userId),
      ...declineRowFields(branch, model, performance.now() - startedAt),
      // The branch that closed the door, and only that: error_code already carries it
      // (not_eligible / no_key / classifier_tool / provider_failed / loop_failed). The message used
      // to ride along in `error_reason`, a column this table does not have - so PostgREST rejected
      // the whole insert and every refusal on this path was written nowhere at all. Zero rows with
      // route='direct_path' in the entire table was the proof. A row that names its branch beats a
      // row that carries the sentence and never lands.
      error_code: branch,
      created_at: new Date().toISOString(),
      };
    const sendDecline = (body: Record<string, unknown>) =>
      fetchImpl(`${deps.config.supabaseUrl}/rest/v1/suly_message_model_log`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: deps.config.serviceRoleKey,
          Authorization: `Bearer ${deps.config.serviceRoleKey}`,
          Prefer: "return=minimal",
        },
        body: JSON.stringify(body),
      });
    let response = await sendDecline(payload);
    // A row that names the branch matters more than the message it was tied to. A door that
    // sends a message id with no row behind it (the site page does) made the foreign key reject
    // the whole insert, so the decline vanished - the exact blindness this row exists to end.
    // One retry without the message id, and the branch is still written.
    if (!response.ok && payload.message_id) {
      response = await sendDecline({ ...payload, message_id: null });
    }
    // A refused row is never silent. Until 16 Dec this table's check constraint did not allow
    // "declined", so every refusal on this path was rejected and the rejection was swallowed: four
    // identical failures in a row left no trace anywhere and looked exactly like her ignoring him.
    // The turn still goes on; the rejection is said out loud so the next audit has something to read.
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error(JSON.stringify({
        fn: "minimal_chat",
        event: "decline_row_rejected",
        branch,
        status: response.status,
        detail: detail.slice(0, 300),
      }));
    }
  } catch (error) {
    console.error(JSON.stringify({
      fn: "minimal_chat",
      event: "decline_row_rejected",
      branch,
      reason: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
    }));
  }
}


/**
 * The door's row: written before anything in the turn can fail, closed in a finally.
 *
 * Until now a turn that hung left nothing at all - not a failure, not a row, not a count. That is why
 * a night of «معلش، مش قادرة أرد دلوقتي» could not be measured and why the first diagnosis was wrong.
 * One row per turn, opened with status "started" and closed as answered / empty / error (or "not_asked"
 * when the turn turned out not to be ours and left for another path). A row that stays "started" is a
 * turn that never finished, which is exactly the fact nobody could see.
 *
 * Neither write may take the answer away from him: a failure here is recorded as an attempt row of its
 * own, so a turn that could not write its row is still visible.
 */
/**
 * The one sentence about work that leaves this path, and it is code's.
 *
 * A sentence that promises work may not exist before the row that backs it. Until 16 Dec that was
 * enforced only for reminders, by matching her words - and a decision based on matching words is
 * fragile and out of bounds by the owner's rule. So the rule is structural: she does not narrate work
 * at all, and the only sentence about work is this one, appended by code when the turn wrote a row.
 * No row, no sentence; nothing to match and nothing to be fooled by two words.
 */
/**
 * The sources, from the rows, written by code - the same shape as the work sentence.
 *
 * She is never asked to reproduce a URL: measured on the benchmark, the url was in what she was given
 * and absent from what she wrote, and nothing between the two strips a link. So the line is built here
 * from the rows of this turn, with the date each source gave, and a row with no url or no date simply
 * does not appear. No rows, no line.
 */
export function sourcesLineFor(rows: readonly { url?: string | null; title?: string | null; published?: string | null }[]): string | null {
  // One formatter for both doors: this delegates rather than keeping a second copy that drifts.
  return sourcesLine(rows.map((row) => ({
    url: String(row.url ?? ""),
    title: String(row.title ?? ""),
    published: String(row.published ?? ""),
  })));
}

/**
 * The sentence a price answer owes when its newest price is older than its subject allows - on this door too.
 *
 * Measured on v607: «الدولار بكام النهاردة» answered from a page dated 2026-09-30 beside the word «النهاردة».
 * The router's digest has carried this sentence since the window landed; this door did not, so the same
 * question could be dated on one door and undated on the other. The date is what stops an old number from
 * reading as a current one, so it cannot live on one door only.
 *
 * It says nothing about removing the row: the old price is real information, and the sources line below
 * still carries its url and its date.
 */
export function priceDateSentenceFor(
  rows: readonly { published?: string | null }[],
  question: string,
  now: Date = new Date(),
): string | null {
  const dates = rows
    .map((row) => publishedDate(String(row.published ?? "")) ?? "")
    .filter((date) => date.length > 0)
    .sort();
  const newest = dates.at(-1) ?? "";
  const sentence = priceDateSentence(newest, todayIso(now, DEFAULT_TURN_TIMEZONE), String(question ?? ""));
  return sentence.length > 0 ? sentence : null;
}

export function workSentenceFor(steps: readonly { tool: string; status: string }[]): string | null {
  const done = steps.filter((step) => step.status === "ok");
  if (done.length === 0) return null;
  if (done.some((step) => step.tool === "task.create")) return "التذكير اتسجل عندي.";
  if (done.some((step) => step.tool === "web.search")) return "البحث ده اللي وصلني دلوقتي.";
  return null;
}

type TurnOutcome = "answered" | "empty" | "error" | "not_asked";

export async function beginTurnRow(rest: RestContext, input: AgentInput): Promise<number | null> {
  // Two attempts, because the row that says a turn started is the only thing standing between a dead
  // turn and a silence. On 16 Dec this insert failed once and the turn ran on with no row at all, and
  // nothing recorded that it had - so the failure is retried once and then written down as loudly as
  // this process can: a structured line the logs will hold, and the row attempt below it.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await rest.fetchImpl(`${rest.base}/rest/v1/suly_ai_request_events`, {
        method: "POST",
        headers: { ...restHeaders(rest.service), Prefer: "return=representation" },
        body: JSON.stringify({
          user_id: input.userId,
          conversation_id: input.conversationId,
          model_id: MINIMAL_CHAT_MODEL_ID,
          status: "started",
          duration_ms: 0,
          error_summary: null,
        }),
      });
      if (response.ok) {
        const rows = await response.json().catch(() => null);
        const id = Array.isArray(rows) ? Number(rows[0]?.id) : NaN;
        if (Number.isFinite(id)) return id;
      } else {
        const body = await response.text().catch(() => "");
        console.error(JSON.stringify({
          fn: "telegram-webhook",
          turn_row_not_written: true,
          attempt,
          status: response.status,
          detail: body.slice(0, 200),
          user_id: input.userId,
          conversation_id: input.conversationId,
        }));
      }
    } catch (error) {
      console.error(JSON.stringify({
        fn: "telegram-webhook",
        turn_row_not_written: true,
        attempt,
        thrown: String(error).slice(0, 200),
        user_id: input.userId,
        conversation_id: input.conversationId,
      }));
    }
  }
  return null;
}

async function closeTurnRow(
  rest: RestContext,
  input: AgentInput,
  id: number | null,
  outcome: TurnOutcome,
  durationMs: number,
  reason: string | null,
): Promise<void> {
  if (id === null) {
    // The row that says the turn happened could not be written. That is its own failure and it is
    // recorded as one, rather than being swallowed with the answer - and if even that write fails,
    // the line goes to the logs so the turn is not a silence in every place at once.
    try {
      await recordAttempt(rest, input, "error", durationMs, "turn_row_not_written", "the begin row for this turn could not be written");
    } catch (error) {
      console.error(JSON.stringify({
        fn: "telegram-webhook",
        turn_row_not_written: true,
        recorded_nowhere: true,
        thrown: String(error).slice(0, 200),
        user_id: input.userId,
        conversation_id: input.conversationId,
        duration_ms: durationMs,
      }));
    }
    return;
  }
  try {
    await rest.fetchImpl(`${rest.base}/rest/v1/suly_ai_request_events?id=eq.${id}`, {
      method: "PATCH",
      headers: restHeaders(rest.service, "return=minimal"),
      body: JSON.stringify({
        status: outcome,
        duration_ms: Math.max(0, Math.round(durationMs)),
        error_summary: reason ? reason.slice(0, 300) : null,
      }),
    });
  } catch {
    await recordAttempt(rest, input, "error", durationMs, "turn_row_not_closed", "the turn's row could not be closed")
      .catch((error) => logAttemptFailure("turn_row_not_closed", error));
  }
}

function outcomeFor(result: MinimalChatOutcome): TurnOutcome {
  if (result.kind === "answered") {
    return result.answer.ok && result.answer.text.trim().length > 0 ? "answered" : "empty";
  }
  if (result.kind === "failed") return result.status ?? "error";
  // "not_applicable" means this path asked nobody: no request was made. It was written as "declined"
  // until 16 Dec, and that word is true about a different thing - it reads as a model refusing, which
  // is how a wrong diagnosis got handed to two lanes in one morning.
  return "not_asked";
}

/**
 * The door around the turn: one row opened before anything can fail, closed in a finally that no
 * early return, throw or abandoned path can skip.
 */
export async function askMinimalChat(
  deps: AgentDeps,
  input: AgentInput,
  options: Parameters<typeof askMinimalChatTurn>[2] = {},
): Promise<MinimalChatOutcome> {
  const rest: RestContext = {
    base: deps.config.supabaseUrl,
    service: deps.config.serviceRoleKey,
    fetchImpl: deps.fetchImpl,
  };
  const startedAt = Date.now();
  const row = await beginTurnRow(rest, input);
  let outcome: TurnOutcome = "error";
  try {
    const result = await askMinimalChatTurn(deps, input, options);
    outcome = outcomeFor(result);
    return result;
  } finally {
    await closeTurnRow(
      rest,
      input,
      row,
      outcome,
      Date.now() - startedAt,
      outcome === "error" ? "the turn did not answer" : outcome === "not_asked" ? "no_request_made" : null,
    );
  }
}

async function askMinimalChatTurn(
  deps: AgentDeps,
  input: AgentInput,
  options: {
    /**
     * Called once the turn is the direct path's and before the provider is asked. The site door
     * uses it to write his own message row first, so a reload keeps his half of the conversation
     * and the twelve-message history she receives contains it. It returns the message row's id,
     * which becomes the turn's user message id.
     */
    beforeAnswer?: (input: AgentInput) => Promise<string | null>;
    /**
     * The offer the previous turn made, when there is one. Present means the conversation holds a file
     * she offered to summarise, and this turn may be the acceptance.
     */
    offer?: { words: string } | null;
    /**
     * Opens the work when he accepts. A database write, not a tool call: the direct path can start a
     * background job without the router and without handing the turn to the old path.
     */
    onOfferAccepted?: () => Promise<boolean>;
    /**
     * The work door this surface opens. Absent means this caller can never open work, which is what
     * keeps a surface that has not opted in exactly as it was.
     */
    workDoor?: MinimalChatWorkDoor;
    /**
     * Which surface this turn came from, recorded on the memory it reads and writes: `site` or
     * `telegram`. One account's memory is the same memory on both, so this is a label, not a scope.
     */
    surface?: string | null;
    /**
     * Keeps the surface's "she is working" signal alive on a long turn. The loop calls it when a
     * turn passes SLOW_TURN_MS; a door that has no signal passes nothing and loses nothing.
     */
    heartbeat?: () => Promise<void>;
  } = {},
): Promise<MinimalChatOutcome> {
  const startedAt = performance.now();
  // AgentDeps carries a required fetch now, so there is nothing to fall back to and nothing to share:
  // the constant that used to be the fallback would have made every caller without one share a single
  // loop-flag cache slot again.
  if (typeof deps.fetchImpl !== "function") {
    throw new Error("askMinimalChatTurn needs an injected fetchImpl: a turn must never read over the live network");
  }
  const fetchImpl = deps.fetchImpl;
  if (!isDirectPathEligible(input)) {
    await noteDecline(deps, fetchImpl, input, declineForLaneFailure("not_eligible"), startedAt);
    return { kind: "not_applicable" };
  }
  // The chat lane comes from the one table, not from a list in this file. If the table cannot be
  // read the turn fails honestly instead of falling back to a copy in code: a lane that exists in two
  // places is a lane that will disagree with itself.
  let chatLane: { id: number; providerId: number; model: string; name: string; apiKey?: string | null }[];
  try {
    chatLane = await laneModelsWithKey({
      supabaseUrl: deps.config.supabaseUrl,
      serviceRoleKey: deps.config.serviceRoleKey,
      lane: "chat",
      fetchImpl,
    });
  } catch (error) {
    console.warn(JSON.stringify({ fn: "minimal_chat", event: "chat_lane_unavailable", reason: error instanceof Error ? error.message : String(error) }));
    await noteDecline(deps, fetchImpl, input, declineForLaneFailure("lane_unavailable"), startedAt);
    return { kind: "failed", reason: "chat_lane_unavailable", status: "error" };
  }
  // An empty list is not a lane whose key is gone, and it is not something to read `.apiKey` off:
  // that threw a TypeError, which the door records under its own generic failure and nobody can read.
  // Say which of the two happened.
  if (chatLane.length === 0) {
    console.warn(JSON.stringify({ fn: "minimal_chat", event: "chat_lane_empty" }));
    await noteDecline(deps, fetchImpl, input, declineForLaneFailure("lane_empty"), startedAt);
    return { kind: "failed", reason: "chat_lane_empty", status: "error" };
  }
  // The first model in the order that has a key, not the first model in the order.
  //
  // Measured 21 Dec: gpt-6-luna sat first in the chat lane with `api_key = null`, and this line read
  // only `chatLane[0]` - so every turn that should have taken the fast path was declined `no_key`
  // and fell back to the loop, where a greeting costs twenty seconds. Forty of those on 17 Dec, one
  // on the 18th, eight, fourteen and eight on the days after: the fast path had been shut since the
  // GateAI key went away and nothing said so. A missing key is the reason to take the next model,
  // exactly as a spend limit or an error is; it is not a reason to close the path.
  const first = firstKeyedModel(chatLane);
  // Only a lane with no usable model at all declines, and then it names the lane rather than one
  // model: naming gpt-6-luna said the key of one model was gone when what was gone was every key in
  // the order.
  if (!first) {
    console.warn(JSON.stringify({ fn: "minimal_chat", event: "chat_lane_unkeyed", models: chatLane.map((model) => model.model) }));
    await noteDecline(deps, fetchImpl, input, declineForLaneFailure("no_key_in_lane"), startedAt);
    return { kind: "not_applicable" };
  }
  // The judgement is a background lane and must never run on the model that talks to him: measured on
  // 15 Dec, every judgement attempt row named gpt-6-luna because the judgement borrowed the chat
  // turn's model. It asks its own lane, and a lane that cannot be read is a turn without a memory -
  // never a turn that quietly spends the chat model on extraction.
  const judgementModel = async (): Promise<{
    model: string;
    endpoint: string;
    key: string;
    step: { providerId: number; model: string; modelId: number };
  } | null> => {
    try {
      const lane = await laneModels({
        supabaseUrl: deps.config.supabaseUrl,
        serviceRoleKey: deps.config.serviceRoleKey,
        lane: "judgement",
        fetchImpl,
      });
      // An empty lane used to reach `model.providerId` and throw a TypeError, so the log said
      // «Cannot read properties of undefined» instead of «the judgement lane has no model in it».
      const model = lane[0];
      if (!model) {
        console.warn(JSON.stringify({
          fn: "minimal_chat",
          event: "judgement_lane_unavailable",
          reason: "the judgement lane returned no model",
        }));
        return null;
      }
      const key = await resolveKey(deps, fetchImpl, model.providerId, model.model);
      if (!key) {
        // The branch that returns null has to say so. Without this line the only trace of a turn that
        // kept nothing was the reply it sent.
        console.warn(JSON.stringify({
          fn: "minimal_chat",
          event: "judgement_key_missing",
          provider_id: model.providerId,
          model: model.model,
        }));
        return null;
      }
      return {
        model: model.model,
        endpoint: key.endpoint,
        key: key.key,
        step: { providerId: model.providerId, model: model.model, modelId: model.id },
      };
    } catch (error) {
      console.warn(JSON.stringify({
        fn: "minimal_chat",
        event: "judgement_lane_unavailable",
        reason: error instanceof Error ? error.message : String(error),
      }));
      return null;
    }
  };
  const resolved = await resolveKey(deps, fetchImpl, first.providerId, first.model);
  if (!resolved) {
    await noteDecline(deps, fetchImpl, input, declineForLaneFailure("key_missing", first.model), startedAt);
    return { kind: "not_applicable" };
  }
  // The model decides whether this turn needs a tool. No word list, no length rule.
  //
  // Except when the turn carries something he sent: a file's text or a picture is in hand here and
  // nowhere else, so there is nothing for a classifier to decide. A turn whose only content is a file
  // has nothing to classify at all, and asking anyway is how his book went to a path that could not
  // see it.
  //
  // The account's memory is read beside the routing question, not after it: one Postgres call that
  // overlaps a provider call instead of adding to the turn's wait. A read that fails is a turn
  // without memory, never a turn without an answer.
  // The offer he was made last turn, and whether this turn takes it. This runs before the routing
  // question, because the classifier reads words and a file in the conversation is not a word: a turn
  // that accepts the offer is answered here, and the job it opens is a row, not a tool call.
  let offerAccepted = false;
  if (options.offer && options.onOfferAccepted && !input.media) {
    offerAccepted = await readsAsAcceptance(
      fetchImpl,
      resolved.endpoint,
      resolved.key,
      options.offer.words,
      input.message,
    );
    if (offerAccepted) offerAccepted = await options.onOfferAccepted();
  }

  // A file that arrives with his words attached is his instruction, not an invitation to offer one.
  // When his message says what to do with it, the work opens now and nobody asks him again.
  let fileWorkOpened = false;
  if (input.media?.kind === "document" && input.message.trim() && options.onOfferAccepted) {
    const instructed = await readsFileInstruction(
      fetchImpl,
      resolved.endpoint,
      resolved.key,
      input.message,
    );
    if (instructed) fileWorkOpened = await options.onOfferAccepted();
  }

  const store = memoryStore(deps.config.supabaseUrl, deps.config.serviceRoleKey, fetchImpl);
  // The row exists before the reply does: one insert, milliseconds, on the reply's path. The
  // judgement that decides what the row becomes runs after the answer, so nothing here costs the
  // reply a model call. `saved` is true only when the insert returned, and it is the only thing a
  // save claim may rest on.
  const stampPromise = stampTurnMemory(store, {
    userId: input.userId,
    message: input.message,
    sourceRef: input.conversationId ?? "turn",
    surface: options.surface ?? null,
  });
  let classifierReading: TurnClassifierReading | null = null;
  const [needsTools, memoryBlock, stamped] = await Promise.all([
    input.media || offerAccepted
      ? Promise.resolve(false)
      : turnNeedsTools(fetchImpl, resolved.endpoint, resolved.key, input.message, (reading) => {
        classifierReading = reading;
      }),
    memoryBlockForTurn(store, {
      userId: input.userId,
      message: input.message,
      surface: options.surface ?? null,
      conversation: input.history.filter((row) => row.role === "user").slice(-3).map((row) => row.content),
    }),
    stampPromise,
  ]);
  // The classifier's row, written once the verdict is in: the same call, the same verdict, one row
  // more. A write that fails is not allowed to cost the reply.
  if (classifierReading) {
    const reading = classifierReading as TurnClassifierReading;
    const classifierRest = { base: deps.config.supabaseUrl, service: deps.config.serviceRoleKey, fetchImpl };
    try {
      await recordTurnClassifier(classifierRest, input, reading);
    } catch (error) {
      // The turn keeps its reply; the missing row is not allowed to be quiet. "Zero rows" has to mean
      // the classifier was never asked, never that the write was lost.
      const reason = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({
        fn: "minimal_chat",
        event: "classifier_row_failed",
        verdict: reading.verdict,
        reason: reason.slice(0, 300),
      }));
      await recordTurnFailure(classifierRest, input, "classifier_row", reason).catch((error) => {
        // The classifier's row is where a refused turn says why. Swallowing it leaves the refusal
        // visible only as a turn that did not answer.
        console.warn(JSON.stringify({
          fn: "minimal_chat",
          event: "classifier_row_unrecorded",
          reason: error instanceof Error ? error.message : String(error),
        }));
      });
    }
  }
  // A failed insert has one thing to say, and it is not in the memory block the read produced.
  const saveFailed = stamped.attempted && !stamped.saved;
  // The thread that moved to another surface rides in the prompt but not in knownText: a fact he
  // states here that happens to match another conversation's last message is still new here, and the
  // writer must not drop it for having seen those words in a block.
  const threadBlock = await readRecentThreads(store, {
    userId: input.userId,
    conversationId: input.conversationId,
  }).then((rows) => buildThreadBlock(rows, input.conversationId)).catch(() => null);
  const memoryBlockForReply = saveFailed
    ? await memoryBlockForTurn(store, {
      userId: input.userId,
      message: input.message,
      surface: options.surface ?? null,
      conversation: input.history.filter((row) => row.role === "user").slice(-3).map((row) => row.content),
      saveFailed: true,
    })
    : memoryBlock;
  const promptBlock = composePromptBlock(memoryBlockForReply, threadBlock);

  // A turn with work in it stays here when the loop is on: it runs in the turn, step by step, until
  // it is done or the budget is spent, and only what does not fit hands off. Off is the line below,
  // unchanged, so the switch reverts a surface without a deploy of anything else.
  // The flag can be narrowed to named accounts, so a proof never runs in his own chat.
  const useLoop = needsTools &&
    await directLoopEnabledForUserFromStore(input.userId, {
      supabaseUrl: deps.config.supabaseUrl,
      serviceRoleKey: deps.config.serviceRoleKey,
      fetchImpl,
    });
  if (needsTools && !useLoop) {
    await noteDecline(deps, fetchImpl, input, declineForLaneFailure("classifier_tool"), startedAt);
    return { kind: "not_applicable" };
  }
  if (options.beforeAnswer) {
    const storedId = await options.beforeAnswer(input).catch(() => null);
    if (storedId) input = { ...input, userMessageId: storedId };
  }
  const rest: RestContext = {
    base: deps.config.supabaseUrl,
    service: deps.config.serviceRoleKey,
    fetchImpl,
  };
  // A link turn reads its page here, after the routing decision and before the model is asked, once
  // per turn and not once per attempt. A page that cannot be read is a fact handed to the model, not
  // a silent fallback: she says it in her own words, and the turn never becomes the router's.
  const reading = carriesLink(input.message)
    ? await readLinkPage(input.message, fetchImpl as unknown as typeof fetch)
    : null;
  // The instruction travels only with a door, and only while the handoff is switched on. Without
  // both, the prompt is the persona, the memory and the conversation, exactly as the lane measured.
  // A conversation flagged is_test is a test, not a person, so the handoff opens there without a probe
  // account joining the list of real ones. The flag is read off the conversation row by the channel and
  // rides on the turn; it is never taken from the request. Read as optional here because the field and
  // this line land in separate patches: before it arrives this is false and the turn is exactly what it
  // was, and the day it arrives the flag starts working with no second change.
  const turnIsTest = (input as { conversationIsTest?: boolean }).conversationIsTest === true;
  const workOpen = Boolean(options.workDoor) && chatWorkEnabled(input.userId, { isTest: turnIsTest });
  // One block protocol per turn: the loop carries its own tool instruction, so the handoff's
  // instruction is not sent with it.
  const workInstruction = workOpen && !useLoop ? workBlockInstruction() : "";
  // What the six-message window dropped, in his own words, so a thread does not lose its subject.
  const digest = historyDigestFor(input.history);
  const body = reading
    ? buildLinkChatBody(input, reading, promptBlock, workInstruction, digest)
    : buildMinimalChatBody(input, promptBlock, workInstruction, fileWorkOpened ? "silent" : "offer", digest);
  // She is no longer told to announce that a job started. Until 16 Dec that instruction was how a
  // promise with no row got out: the sentence was hers and the row was whatever the queue did after.
  // The announcement is code's now - see workSentenceFor - and it exists only when a row exists.
  // The offer is still only for a file that arrived with no instruction: he asked for the summary,
  // so he is not asked again whether he wants it.
  if (input.media?.kind === "document" && !(offerAccepted || fileWorkOpened)) {
    // No instruction came with the file, so this is the one case that gets an offer: what it is, and
    // whether he wants it summarised or studied.
    body.messages.push({
      role: "user",
      content:
        "استخدمي الملاحظات دي عشان تقوللي له اسم الملف وعدد صفحاته، وسطر واحد عن موضوعه، واسأليه تحب تلخصه ولا نذاكر منه.",
    });
  }
  const pageMeta = reading
    ? {
      page_url: reading.url,
      page_read: reading.ok ? reading.source : "failed",
      page_chars: reading.ok ? reading.text.length : 0,
      ...(reading.ok ? { page_thin: reading.thin } : { page_reason: reading.reason }),
    }
    : null;

  /**
   * What this turn taught the account, written before the reply is stored and before it goes out.
   *
   * Shared by the single call and the loop: both deliver one reply, and both owe the same judgement.
   * A judgement that fails costs the memory, never the turn.
   */
  const writeMemoryForTurn = (spoken: string, judge: Judge | null): Promise<TurnMemoryOutcome> =>
    writeTurnMemory(spoken, judge, {
      store,
      input,
      surface: options.surface ?? null,
      memoryBlockForReply,
      stampId: stamped.stampId,
      fetchImpl,
      keepAlive,
      recordAttempt: (status, durationMs, code, detail, step) =>
        recordAttempt(rest, input, status, durationMs, code, detail, step ?? undefined),
      recordJudgement: (step, usage) => recordJudgement(rest, input, step, usage),
      enqueue: enqueueMemoryJudgement,
      finish: finishMemoryWrite,
    });

  // The loop. A turn with work in it runs here: she asks for a tool, the server runs it, the result
  // goes back to her as data, and the first reply with no block in it is the one he reads.
  if (useLoop) {
    const loopStore = {
      supabaseUrl: deps.config.supabaseUrl,
      serviceRoleKey: deps.config.serviceRoleKey,
      fetchImpl,
    };
    const resume = await readDirectResume(loopStore, {
      userId: input.userId,
      conversationId: input.conversationId,
    }).catch(() => null);
    const callModel = async (messages: LoopMessage[], limits: { maxTokens?: number }): Promise<LoopCall> => {
      // The same chat lane the turn used: the loop does not get a list of its own.
      for (const laneModel of chatLane) {
        const stepKey = laneModel.id === first.id
          ? resolved
          : await resolveKey(deps, fetchImpl, laneModel.providerId, laneModel.model);
        if (!stepKey) continue;
        const result = await attemptOnce(fetchImpl, stepKey.endpoint, stepKey.key, {
          ...body,
          model: laneModel.model,
          messages,
          max_tokens: limits.maxTokens ?? body.max_tokens,
        });
        if (result.ok) {
          return { ok: true, text: result.text, promptTokens: result.promptTokens, completionTokens: result.completionTokens };
        }
        // A fatal error fails the same way on every model in the chain, so only a provider fault is
        // worth the next step.
        if (!result.retry) return { ok: false, reason: result.code };
      }
      return { ok: false, reason: "chain_exhausted" };
    };
    /**
     * One read of a connected account, for every connector on the loop.
     *
     * The key, the vendor call and the count are the same for each toolkit, and the count is the part
     * that must not be guessed: no count is "I could not read the answer", never "zero messages",
     * because a zero is a claim about his own account that an unparsed response does not support.
     */
    type ConnectorReadOutcome =
      | { ok: true; toolSlug: string; result: unknown; observed: number }
      | { ok: false; unavailable: "not_connected" | "account_not_active" | "no_read_tool" | "unreadable" | "more_than_one_account" };
    const readConnector = async (
      toolkit: "gmail" | "googlecalendar" | "googledrive",
      input: { userId: string; query: string; limit: number },
    ): Promise<ConnectorReadOutcome> => {
      const keyResponse = await fetchImpl(
        `${deps.config.supabaseUrl}/rest/v1/rpc/suly_service_get_composio_api_key`,
        {
          method: "POST",
          headers: {
            apikey: deps.config.serviceRoleKey,
            Authorization: `Bearer ${deps.config.serviceRoleKey}`,
            "Content-Type": "application/json",
          },
          body: "{}",
        },
      ).catch(() => null);
      if (!keyResponse || !keyResponse.ok) return { ok: false, unavailable: "unreadable" };
      const apiKey = String(await keyResponse.json().catch(() => "")).trim();
      if (!apiKey) return { ok: false, unavailable: "unreadable" };
      const outcome = await runComposioReadOnlyTask(apiKey, input.userId, toolkit, input.query, { query: input.query, limit: input.limit });
      if ("unavailable" in outcome) return { ok: false, unavailable: outcome.unavailable };
      const shaped = outcome.result as { observed_record_count?: unknown } | null;
      const observed = Number(shaped?.observed_record_count);
      if (!Number.isFinite(observed)) return { ok: false, unavailable: "unreadable" };
      return { ok: true, toolSlug: outcome.toolSlug, result: outcome.result, observed };
    };
    const tools = directLoopTools({
      supabaseUrl: deps.config.supabaseUrl,
      serviceRoleKey: deps.config.serviceRoleKey,
      fetchImpl,
      client: documentRest(deps.config.supabaseUrl, deps.config.serviceRoleKey, fetchImpl),
      // What day it is here: a dated answer is checked against his own date, not the server's.
      today: todayIso(new Date(deps.now?.() ?? Date.now()), deps.timezone),
      searchKey: searchKeyResolver({
        supabaseUrl: deps.config.supabaseUrl,
        serviceRoleKey: deps.config.serviceRoleKey,
        fetchImpl,
      }),
      // The same rule the router applies: a price question searches with no time window. Without it this
      // path went on sending the week the model asked for, which is the shape that returned instagram and
      // foreign shops for an Egyptian price question.
      priceQuestion: detectEgyptIntent(input.message ?? "")?.kind === "price",
    });
    // The work door is a tool, not something called after the reply: the row exists before she can
    // write a sentence about a delivery. Without a door on this surface there is no tool and no work.
    if (workOpen && options.workDoor) {
      const door = options.workDoor;
      tools.push(
        workOpenTool((order) =>
          door.handOff({
            userId: input.userId,
            conversationId: input.conversationId,
            userMessageId: input.userMessageId,
            order: { objective: order.objective, expectedSeconds: order.expectedSeconds ?? null },
          })
        ),
      );
    }
    // The file he asked for, made inside the turn: the text she produced becomes a PDF in his own
    // account, and the answer carries the reference this channel already sends. Without it the promise
    // rule can only forbid a promise; with it, «هجهزلك ملخص في PDF» can be true.
    tools.push(
      documentsDeliveryTool({
        // The writers live in document-render: pdf-lib and fontkit in this bundle made the webhook
        // undeployable while the same tree deployed fine from site-chat. One place carries the weight.
        render: async (format, title, content) => {
          const response = await fetchImpl(`${deps.config.supabaseUrl}/functions/v1/document-render`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${deps.config.serviceRoleKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ format, title, content }),
          });
          if (!response.ok) throw new Error(`render_${response.status}`);
          return new Uint8Array(await response.arrayBuffer());
        },
        // A store that answers "the request was accepted" is not a store that holds the object.
        // Measured at 23:34: the upload answered 2xx, the tool reported 430,416 bytes and a
        // reference, and the bucket had nothing at that key — the reply carried a link to a file
        // that was never written. So the write is confirmed by reading the key back, and the step
        // fails with the key and what the store said, so the next turn names the cause instead of
        // sending somebody looking for a service key.
        store: async (path, bytes, mime) => {
          const url = `${deps.config.supabaseUrl}/storage/v1/object/suly-media/${path}`;
          const headers = {
            apikey: deps.config.serviceRoleKey,
            Authorization: `Bearer ${deps.config.serviceRoleKey}`,
          };
          const upload = await fetchImpl(url, {
            method: "POST",
            headers: { ...headers, "Content-Type": mime, "x-upsert": "true" },
            body: bytes as unknown as BodyInit,
          });
          if (!upload.ok) {
            const said = await upload.text().catch(() => "");
            return { ok: false, detail: `post=${upload.status} body=${said.slice(0, 120)}` };
          }
          const head = await fetchImpl(url, { method: "HEAD", headers }).catch(() => null);
          const length = Number(head?.headers.get("content-length") ?? "-1");
          if (!head || !head.ok || length !== bytes.byteLength) {
            return {
              ok: false,
              detail: `post=${upload.status} head=${head ? head.status : "no answer"} ` +
                `head_bytes=${Number.isFinite(length) ? length : "none"} wrote=${bytes.byteLength}`,
            };
          }
          return { ok: true };
        },
        // The produced file goes where documents already live, beside the ones he sends, so a later
        // turn can name it the same way. Never a copy of the text: the row is the pointer.
        record: async (input) => {
          try {
            const response = await fetchImpl(`${deps.config.supabaseUrl}/rest/v1/reference_documents`, {
              method: "POST",
              headers: {
                apikey: deps.config.serviceRoleKey,
                Authorization: `Bearer ${deps.config.serviceRoleKey}`,
                "Content-Type": "application/json",
                Prefer: "return=representation",
              },
              body: JSON.stringify({
                user_id: input.userId,
                conversation_id: input.conversationId,
                name: input.name,
                mime: input.mime,
                chars: input.chars,
                parts: 0,
                source: "file.make",
              }),
            });
            if (!response.ok) return null;
            const rows = await response.json().catch(() => null) as { id?: string }[] | null;
            return rows?.[0]?.id ?? null;
          } catch {
            return null;
          }
        },
      }),
      // Reading his mailbox, his calendar and his drive: inside his account, nothing leaves it. The write half
      // is deliberately absent - a message sent as him, or an event created for him, needs his
      // approval of the recipient and the words, which a loop step cannot carry, and both are
      // refused by name in assertNoCommittingTool.
      gmailReadTool({ read: (input) => readConnector("gmail", input) }),
      calendarReadTool({ read: (input) => readConnector("googlecalendar", input) }),
      driveReadTool({ read: (input) => readConnector("googledrive", input) }),
    );

    // The surface is assembled by pushing into an array, from four modules, and until now nothing
    // compared what a turn was offered against the list anyone believed it had: gmail.read reached
    // his turn while appearing in no list, and file.make showed up in a step row while
    // direct_loop_tools.ts named no such tool. The declared list lives in _shared/direct_surface.ts
    // with a test holding the modules against it; this catches a module that is never pushed.
    {
      const surfaceGaps = directSurfaceGaps(tools.map((tool) => tool.name), { withOptional: Boolean(workOpen && options.workDoor) });
      if (surfaceGaps.missing.length > 0 || surfaceGaps.undeclared.length > 0) {
        console.error(JSON.stringify({
          fn: "minimal_chat",
          event: "direct_surface_gap",
          missing: surfaceGaps.missing,
          undeclared: surfaceGaps.undeclared,
        }));
      }
    }
    const loop = await runDirectLoop(
      {
        requestId: requestIdFor(input.userMessageId),
        callModel,
        tools,
        recordStep: async (row) => {
          await recordDirectStep(loopStore, { userId: input.userId, conversationId: input.conversationId, row });
        },
        heartbeat: options.heartbeat,
      },
      {
        // The loop is the only path that searches, so it is the only path that needs the date, and
        // it gets it here: the caller knows the account's zone and the clock at the moment of the
        // turn. The plain reply above is untouched - his chat answers exactly as it did.
        systemPrompt: `${String(body.messages[0]?.content ?? MINIMAL_CHAT_PERSONA)}\n\n${
          currentDateLine(new Date(deps.now?.() ?? Date.now()), deps.timezone)
        }`,
        context: {
          userId: input.userId,
          conversationId: input.conversationId,
          surface: options.surface ?? null,
          // The id of the message being answered: the reminder writer keys its row on it, so the same
          // request cannot make a second row and a retried turn cannot make a duplicate.
          requestKey: input.userMessageId ?? null,
        },
        // The loop only takes a turn with work in it, and such a turn is text: a photo or a document
        // is answered by the single call above. Parts are dropped rather than guessed at.
        messages: body.messages.slice(1)
          .map((message) => ({
            role: message.role,
            content: typeof message.content === "string" ? message.content : "",
          }))
          .filter((message) => message.content.length > 0),
        objective: input.message,
        // The end-of-turn guard the router has had all along and this path has not. Until it existed,
        // every rule added to this prompt was a wish: measured 15 Dec 23:55, she held task.create and
        // answered «مفيش عندي مؤقت» and wrote no row.
        workGuard: { userText: input.message },
        resumeLine: resume ? resumeLineFor(resume) : null,
        onResume: async (next) => {
          await writeDirectResume(loopStore, { userId: input.userId, conversationId: input.conversationId, resume: next });
        },
      },
    );
    // The resume row is spent once it has been used, so a continuation cannot fire twice.
    if (resume) await clearDirectResume(loopStore, { conversationId: input.conversationId }).catch(() => false);
    if (!loop.ok) {
      // A failed turn is a turn that happened. Until 16 Dec this branch wrote nothing at all: no reply
      // row, no attempt row, no cost - only a decline call and a reason string that died with the
      // request. That is why a day of «معلش، مش قادرة أرد دلوقتي» left one matching message row in the
      // whole table, and why a failure he calls very frequent never appeared in any count. A failure
      // has the same weight in the record as a success, or the record is a fiction.
      await recordAttempt(
        rest,
        input,
        "empty",
        loop.turnMs,
        loop.reason ?? "loop_failed",
        `every model in the chat lane was tried and none returned text (${chatLane.map((entry) => entry.model).join(", ")})`,
        { model: first.model, modelId: first.id },
        { providerId: first.providerId, promptTokens: loop.promptTokens, completionTokens: loop.completionTokens },
      ).catch((error) => logAttemptFailure(loop.reason ?? "loop_failed", error));
      await noteDecline(deps, fetchImpl, input, declineForLaneFailure("loop_failed"), startedAt);
      // The sentence he reads is the turn's answer, so it belongs in the transcript with the other
      // answers. A turn that spoke and left no row is the same defect as a promise with no row.
      await persistTurn(rest, input, MINIMAL_CHAT_FAILURE_SENTENCE, loop.turnMs, null, {
        promptTokens: loop.promptTokens,
        completionTokens: loop.completionTokens,
      }).catch((error) => {
        // The failure sentence he read and the row that records it are the same fact. Losing the row
        // silently is how a day of failure sentences went missing on 16 Dec.
        console.warn(JSON.stringify({
          fn: "minimal_chat",
          event: "failure_sentence_unrecorded",
          reason: error instanceof Error ? error.message : String(error),
        }));
      });
      return { kind: "failed", reason: loop.reason ?? "loop_failed", status: "empty" };
    }
    // The word-matching reminder guard lived here until 16 Dec: it fired on a reminder-shaped claim
    // and replaced the sentence. It is gone, because it decided from her words, and the benchmark's
    // own phrasing walked straight past it. What replaces it is structural: the prompt forbids her to
    // narrate work, and the only sentence about work is appended below from the steps that ran.
    const emptyAnswer = loop.text.trim().length === 0;
    const spoken = loop.text.trim() || MINIMAL_CHAT_FAILURE_SENTENCE;
    // The row first, the sentence second: workSentenceFor returns nothing when no step succeeded, so a
    // promise cannot exist without a row behind it.
    const workLine = workSentenceFor(loop.steps);
    // The sources line is written here, from the rows the turn opened, and not by her: measured on
    // T6, the rows carried a url and a date and the answer carried neither. Appended after her words
    // so nothing she wrote can remove it, and empty when the turn searched nothing.
    const rows = searchRowsFrom(loop.evidence);
    const sources = sourcesLineFor(rows);
    // The date before the list: a number whose source is old is dated in the sentence and still linked in
    // the list, the same shape the router's digest produces for the same question.
    const priceDated = priceDateSentenceFor(rows, input.message);
    const delivered = [spoken, workLine, priceDated, sources].filter((part) => part && part.length > 0).join("\n\n");
    // An empty answer is not a success. Until 16 Dec this row was written as "success" before the
    // sentence was even chosen, so a third of the direct path's turns failed while its own record said
    // they had succeeded - and the only trace was a sentence that never reached the table. The status
    // is what actually happened, and the cost stays attached to it: a failure that cost money is still
    // a failure, and the price of it is the number that makes it worth fixing.
    await recordAttempt(
      rest,
      input,
      emptyAnswer ? "empty" : "success",
      loop.turnMs,
      emptyAnswer ? "empty_answer" : null,
      emptyAnswer ? "the loop returned no text; the turn answered with the failure sentence" : null,
      { model: first.model, modelId: first.id },
      { providerId: first.providerId, promptTokens: loop.promptTokens, completionTokens: loop.completionTokens },
    ).catch((error) => logAttemptFailure(null, error));
    // The fact first, the sentence second: a turn that dies between the two loses what he can ask
    // for again, not what he cannot. A memory write that fails is recorded on the turn instead of
    // vanishing, so the rows say a reply went out that kept nothing.
    const kept = await writeMemoryThenPersist(
      async () => writeMemoryForTurn(delivered, await judgementModel()),
      (delivered) =>
        persistTurn(rest, input, delivered, loop.turnMs, pageMeta, {
          promptTokens: loop.promptTokens,
          completionTokens: loop.completionTokens,
        }),
      delivered,
    );
    if (kept.memory === "lost") {
      await recordAttempt(rest, input, "error", loop.turnMs, "memory_write_failed", "the turn answered and its memory write failed")
        .catch((error) => logAttemptFailure("memory_write_failed", error));
    } else if (kept.memory === "queued") {
      // A queued row is closed by the worker through the turn it belongs to. With no turn id there is
      // nothing to close it by, and a row that can never be closed is worse than no row: the job row
      // is the record then.
      if (input.userMessageId) {
        await recordAttempt(rest, input, "queued", loop.turnMs, "memory_write_queued", "the turn answered and its memory write went to the queue")
          .catch((error) => {
            console.warn(JSON.stringify({
              fn: "minimal_chat",
              event: "queued_attempt_unrecorded",
              reason: error instanceof Error ? error.message : String(error),
            }));
          });
      }
    }
    // The reply row is the only record of the turn. When it does not land, the turn still happened and
    // he still read an answer, so the row that says so is the difference between a missing reply and a
    // reply nobody wrote down. Swallowing this is how a day of failure sentences went missing.
    if (kept.persistFailed) {
      await recordAttempt(rest, input, "error", loop.turnMs, "reply_not_persisted", "the turn answered and its reply row did not land")
        .catch((error) => logAttemptFailure("reply_not_persisted", error));
    }
    return { kind: "answered", answer: { ok: true, text: kept.text, model: MINIMAL_CHAT_MODEL, minimal: true } };
  }

  let last: AttemptResult | null = null;
  for (const laneModel of chatLane) {
    // The lane's first model resolved its key above; a later one resolves its own, and only when it is
    // actually reached, so a healthy turn never pays for a second lookup.
    const step = { model: laneModel.model, modelId: laneModel.id, providerId: laneModel.providerId };
    const stepKey = laneModel.id === first.id
      ? resolved
      : await resolveKey(deps, fetchImpl, laneModel.providerId, laneModel.model);
    if (!stepKey) continue;
    if (laneModel.id !== first.id) {
      // A free model answering a user turn is a degradation, and it is written as one.
      console.log(JSON.stringify({
        fn: "minimal_chat",
        event: "lane_degraded",
        lane: "chat",
        refused: chatLane.slice(0, chatLane.indexOf(laneModel)).map((entry) => entry.model),
        answered: laneModel.model,
      }));
    }
    const stepBody = laneModel.id === first.id ? body : { ...body, model: laneModel.model };
    const result = await attemptOnce(fetchImpl, stepKey.endpoint, stepKey.key, stepBody);
    last = result;
    if (result.ok) {
      // The block is a control payload, never words for him: what he reads, what is stored as her
      // message and what memory learns is the text around it. A reply that was only a block has
      // nothing to say yet, and the work it asked for is not opened on words he never received.
      const handed = readWorkBlock(result.text);
      const spoken = handed ? handed.text : result.text;
      if (spoken.trim().length === 0) {
        await recordAttempt(rest, input, "error", result.durationMs, "empty_response", "the reply was only a work block", step)
          .catch((error) => logAttemptFailure("empty_response", error));
        return { kind: "failed", reason: "empty_response", status: "empty" };
      }
      // The provider's own count travels with the answer and used to be dropped right here: the call
      // parsed prompt_tokens and completion_tokens and the row was written without them, so every
      // direct_path row was a call that cost money with no cost on it. The reply is the call he pays
      // for on every message, so this is the counter, not a detail.
      await recordAttempt(rest, input, "success", result.durationMs, null, null, step, {
        providerId: step.providerId,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
      }).catch((error) => logAttemptFailure(null, error));
      // The trace goes in before the answer goes out, so a delivered reply is always recorded.
      // What this turn taught the account, written after the answer exists and after it is delivered.
      //
      // It used to be a bare floating promise. Measured on 15 Dec on fresh accounts, the same plain
      // fact stored on one turn and vanished on the next, and the difference was the clock: the turns
      // whose judgement answered in 83ms and 195ms stored the row, the turn that took 1138ms stored
      // nothing. A promise that is neither awaited nor handed to the runtime dies with the response,
      // and that is how a fact he said became a fact she never knew.
      //
      // So it is awaited while it is quick: an answer inside the budget is written before the reply
      // returns, which is the common case because most turns carry nothing to write. Past the budget
      // the runtime holds it (`waitUntil`) instead of a bare promise, and the delay is logged so the
      // slow case is visible rather than silent. A judgement that fails still costs the memory, never
      // the turn.
      // The fact is written before the reply is stored, so the window between them cannot lose it.
      const kept = await writeMemoryThenPersist(
        async () => writeMemoryForTurn(spoken, await judgementModel()),
        (delivered) =>
          persistTurn(rest, input, delivered, result.durationMs, pageMeta, {
            promptTokens: result.promptTokens,
            completionTokens: result.completionTokens,
          }),
        spoken,
      );
      if (kept.memory === "lost") {
        await recordAttempt(rest, input, "error", result.durationMs, "memory_write_failed", "the turn answered and its memory write failed", step)
          .catch((error) => logAttemptFailure("memory_write_failed", error));
      } else if (kept.memory === "queued") {
        // Same rule as the loop: no turn id, no row to close, so no row.
        if (input.userMessageId) {
          await recordAttempt(rest, input, "queued", result.durationMs, "memory_write_queued", "the turn answered and its memory write went to the queue", step)
            .catch((error) => {
              console.warn(JSON.stringify({
                fn: "minimal_chat",
                event: "queued_attempt_unrecorded",
                reason: error instanceof Error ? error.message : String(error),
              }));
            });
        }
      }
      // And the work opens after the reply is written: a queue that is down costs him nothing he has
      // already read, and a handoff that throws still leaves the answer in place.
      if (handed?.order && workOpen && options.workDoor) {
        await options.workDoor.handOff({
          userId: input.userId,
          conversationId: input.conversationId,
          userMessageId: input.userMessageId,
          order: handed.order,
        }).catch(() => ({ enqueued: false }));
      }
      return {
        kind: "answered",
        answer: { ok: true, text: kept.text, model: step.model, minimal: true },
      };
    }
    await recordAttempt(rest, input, "error", result.durationMs, result.code, result.reason, step)
      .catch((error) => logAttemptFailure(result.code, error));
    // A fatal error (a malformed request, an auth failure) would fail the same way on the next
    // model, so only a provider fault is worth the next step in the chain.
    if (!result.retry) break;
  }
  await noteDecline(deps, fetchImpl, input, declineForLaneFailure("provider_failed"), startedAt);
  return { kind: "failed", reason: last && !last.ok ? last.code : "unknown", status: "error" };
}

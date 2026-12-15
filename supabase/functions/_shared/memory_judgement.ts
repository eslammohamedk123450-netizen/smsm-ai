// The judgement, in one place.
//
// Every surface that writes a memory asks the same question - what did this turn teach the account -
// and there is exactly one answer for it. It started on the direct path and the router kept a second
// writer: a word rule (distillTurnMemory) deciding the same question with patterns. Two owners of one
// decision is how a shape slips past a second door: on 15 Dec «خلي بالك من دلوقتي إنت ترد عليّ بالعامية
// المصرية دايماً» was stored as a preference about him, and an instruction to her is not a fact about
// him. The model decides here, once, and the writer carries out what it marked.
//
// Nothing here may fail a turn. A judgement that throws is a turn without a memory: the caller has
// already delivered the answer, and this file never throws and never returns anything to act on.

import { rememberAccountMemory, restatesTheTurn } from "./account_memory.ts";

/** One line of why something failed, for the log. Never thrown, never shown to him. */
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return String(error ?? "unknown").slice(0, 300);
}

/** The fetch this module drives: the path's own, so a test never reaches the network. */
export type JudgementFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The store the account's writer speaks. Passed through, never inspected here. */
export type JudgementStore = unknown;

export type MemoryKindName = "fact" | "preference" | "event" | "task" | "note";

export interface ExtractedMemory {
  content: string;
  kind: MemoryKindName;
  importance: number;
}

/** The one instruction the extraction call carries. Not her prompt: a separate, internal question. */
export const MEMORY_EXTRACTION_SYSTEM = `اقري رسالة صاحب الحساب وردّ سولينا عليها، واكتبي الحاجات اللي تخصه هو وتستاهل تفتكريها في محادثة تانية: حقيقة عنه، تفضيل، خطة، شخص مهم، تاريخ، همّ أو قلق، حاجة بيكرهها.
مش كل دور فيه حاجة تستاهل: التحية، والسؤال اللي مالهوش حاجة عنه، والأمر اللي مفيهوش كلام عنه، دول بياخدوا [] وخلاص.
ولو رسالته أمر أو طلب منك تعملي حاجة - زي «شوفي كده» أو «ابعتيللي» - ده مش حقيقة عنه، متكتبيش منه حاجة عن صاحب الحساب.
والتعليمات اللي بتقولك إنت تتكلمي إزاي أو تتصرفي إزاي - اللغة، الأسلوب، الطول، إمتى تردي، تنادي عليه بإيه، تفتكري إيه - دي تعليمات ليكي إنت، مش حقيقة عنه، ومكانهاش في ذاكرته. «خلي بالك من دلوقتي إنت ترد عليّ بالعامية المصرية دايماً» تعليم ليكي إنت، مش تفضيل عنه، حتى لو اتكتب بصيغة «يفضل». اللي يتكتب هو اللي بيقول هو مين أو بيحب إيه أو بيعمل إيه في حياته هو - زي «أنا بحب القهوة التركي».
وكل حاجة تكتبيها حدّدي about بتاعها: "him" لو الحاجة عنه هو، و"her" لو هي تعليم ليكي إنت. وأي حاجة about بتاعها "her" متكتبيهاش خالص.
ولو رسالته سؤال ومفيش جوّاه حاجة عن نفسه - زي «أنا ساكن فين؟» وهو لسه مقالش مكانه - سيبيها []. إنما لو قال حاجة عن نفسه وهو بيسأل - زي «مش فاكرة إني بحب القهوة السادة؟» - اكتبي الحاجة اللي قالها هو، مش السؤال.
اكتبي JSON بس، من غير أي كلام تاني، بالشكل ده:
{"memories":[{"content":"جملة قصيرة بصيغة الغائب عن صاحب الحساب","kind":"fact|preference|event|note","importance":1,"about":"him"}]}
importance من 1 لـ 5: 5 لحاجة عن هويته (اسمه، شغله، سكنه)، و3 لتفضيل أو خطة، و1 لتفصيلة عابرة. أقصى حاجة ٣ عناصر. ولو مفيش حاجة تستاهل، اكتبي {"memories":[]}.`;

const EXTRACTION_MAX_TOKENS = 400;

function parseMemories(raw: string): ExtractedMemory[] {
  const text = raw.trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (parsed as { memories?: unknown })?.memories;
  if (!Array.isArray(list)) return [];
  const out: ExtractedMemory[] = [];
  for (const item of list) {
    const row = item as { content?: unknown; kind?: unknown; importance?: unknown; about?: unknown };
    // A rule for her is not a fact about him. The extraction is asked to mark every row with who it
    // is about, and the ones it marks "her" are dropped here: on 15 Dec «خلي بالك من دلوقتي إنت ترد
    // عليّ بالعامية المصرية دايماً» was stored as «يفضل أن تكون الردود عليه بالعامية المصرية دائمًا»,
    // a preference about him that he never stated. The judgement is the model's; the filter is ours,
    // so a row it marks as an instruction can never reach the account however it is phrased.
    const about = String(row?.about ?? "").trim().toLowerCase();
    if (about && about !== "him") continue;
    const content = String(row?.content ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (content.length < 6) continue;
    const kind: MemoryKindName = ["fact", "preference", "event", "note"].includes(String(row?.kind))
      ? (String(row.kind) as MemoryKindName)
      : "note";
    const importance = Math.min(5, Math.max(1, Math.trunc(Number(row?.importance ?? 3)) || 3));
    out.push({ content, kind, importance });
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Words of three letters or more, so a memory has to be about what he said this turn.
 *
 * This is the one thing that stops the model from writing a memory he never gave it: a row whose
 * words do not appear in his own message is dropped, whatever the model thought of it.
 */
function anchoredIn(message: string, content: string): boolean {
  const words = (value: string) =>
    value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3);
  const said = new Set(words(message));
  if (said.size === 0) return false;
  return words(content).some((word) => said.has(word));
}

/**
 * A question whose answer is inside the question is not a statement of fact.
 *
 * On 15 Dec, on his own account, «أنا ساكن فين» and «بقول أنا ساكن فين» were written down as two
 * facts about him - they look like a sentence and they ask where he lives. A memory has to add
 * something his words did not already carry, so a row made only of the question's own words is
 * dropped when the turn is a question.
 */
/** One model call, no tools, low ceiling: what in this turn is worth carrying forward. */
export async function extractTurnMemories(
  fetchImpl: JudgementFetch,
  endpoint: string,
  key: string,
  input: {
    message: string;
    answer: string;
    model: string;
    /**
     * What the judgement cost, reported the moment it comes back. It runs on every delivered turn, so
     * an unlogged call is a bill the owner cannot see: measured on his key, one judgement is about 404
     * tokens. The caller records it as its own attempt row with route `memory_judgement`.
     */
    onUsage?: (usage: { promptTokens: number; completionTokens: number; durationMs: number }) => void;
  },
): Promise<ExtractedMemory[]> {
  const message = input.message.trim();
  if (message.length < 3) return [];
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: input.model,
        messages: [
          { role: "system", content: MEMORY_EXTRACTION_SYSTEM },
          {
            role: "user",
            content: `رسالته: ${message}\n\nردّك: ${input.answer.slice(0, 400)}`,
          },
        ],
        temperature: 0,
        max_tokens: EXTRACTION_MAX_TOKENS,
        stream: false,
      }),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    input.onUsage?.({
      promptTokens: Math.max(0, Math.trunc(Number(payload.usage?.prompt_tokens ?? 0)) || 0),
      completionTokens: Math.max(0, Math.trunc(Number(payload.usage?.completion_tokens ?? 0)) || 0),
      durationMs: Date.now() - startedAt,
    });
    const raw = String(payload.choices?.[0]?.message?.content ?? "");
    return parseMemories(raw)
      .filter((memory) => anchoredIn(message, memory.content))
      .filter((memory) => !restatesTheTurn(message, memory.content));
  } catch (error) {
    console.warn("memory_extraction_failed", errorMessage(error));
    return [];
  }
}

export interface JudgedTurn {
  userId: string;
  message: string;
  surface?: string | null;
  answer: string;
  conversationId?: string | null;
  /** The model that answers the turn, so the extraction speaks the same model. */
  model: string;
  endpoint: string;
  key: string;
  fetchImpl: JudgementFetch;
  /** Called with what the judgement cost, so the owner's bill is measured rather than estimated. */
  onJudged?: (usage: { promptTokens: number; completionTokens: number; durationMs: number }) => void;
}

/**
 * Her judgement, written down. Nothing is written for a turn with nothing to carry, and every
 * failure is a turn without a memory rather than a turn that went wrong.
 */
export async function rememberWhatMatters(
  store: JudgementStore | null,
  turn: JudgedTurn,
): Promise<number> {
  if (!store || !turn.userId) return 0;
  const memories = await extractTurnMemories(turn.fetchImpl, turn.endpoint, turn.key, {
    message: turn.message,
    answer: turn.answer,
    model: turn.model,
    onUsage: turn.onJudged,
  });
  let written = 0;
  for (const memory of memories) {
    try {
      const id = await rememberAccountMemory(store as never, {
        userId: turn.userId,
        content: memory.content,
        kind: memory.kind,
        scope: memory.kind === "task" ? "conversation" : "person",
        surface: turn.surface ?? "app",
        sourceRef: turn.conversationId ?? null,
        importance: memory.importance,
      });
      if (typeof id === "string" && id.length > 0) written += 1;
    } catch (error) {
      console.warn("memory_write_failed", errorMessage(error));
    }
  }
  return written;
}

// What the three cases actually cost: a greeting, a company question, and a question about a file.
//
// The design's whole claim is a number that drops while the answer stays right, so the number is
// measured on the text the router would really send - the system prompt plus whatever the turn
// carries - and not on an estimate of it. Run it with:
//
//   deno run --allow-read scripts/reference-library-measure.ts > /tmp/measure.json
//   python3 scripts/measure_tokens.py
//
// The character counts are here; the token counts are in the harness beside it, because a character
// count is the same on every model and a token count is not.
import { buildPrunedSystemPrompt } from "../supabase/functions/_shared/pruned_prompt.ts";
import { buildSulyIdentityContext } from "../supabase/functions/_shared/identity_context.ts";
import { EGYPTIAN_PERSONA_LAYER } from "../supabase/functions/_shared/egyptian_persona.ts";
import { referenceBlockForTurn } from "../supabase/functions/_shared/reference_library.ts";
import { documentPartAnswer, splitDocumentParts } from "../supabase/functions/_shared/document_parts.ts";

const GREETING = "مساء الخير يا سولينا";
const COMPANY_QUESTION = "مين صاحب الشركة وإيه اللي بتعمله؟";
const DOCUMENT_QUESTION = "إيه اللي بيقوله الجزء بتاع حماية الوكلاء والأدوات؟";
// The owner's own example, on a handout shaped like the one he described: five questions, one per page.
const HANDOUT_QUESTION = "إيه جواب سؤال خمسة؟";
// A real Arabic document from this repository, used as the file the person sent. The point is the
// shape of the case, not this file: a file far bigger than one turn, and one question about one part.
const DOCUMENT_PATH = "docs/SULY_AUTONOMOUS_AGENT_PLATFORM_MASTER_PLAN_AR.md";
// What the Telegram intake sends today when a document arrives: the first 6,000 characters, inlined.
const TODAY_DOCUMENT_INLINE = 6000;

const document = await Deno.readTextFile(DOCUMENT_PATH);
const parts = splitDocumentParts(document);
const partAnswer = documentPartAnswer(parts, DOCUMENT_QUESTION);

const HANDOUT = [
  "ورقة أسئلة المحاضرة الأولى\n\nسؤال ١: إيه الفرق بين الذاكرة والسجل؟",
  "سؤال ٢: إمتى بنستخدم التخزين المؤقت؟",
  "سؤال ٣: ليه بنقيس التوكنز قبل الرد؟",
  "سؤال ٤: إزاي بنوزع الطلبات على المفاتيح؟",
  "سؤال ٥: إيه اللي بيحصل لما الكوتة تخلص؟\n\nالجواب: الطلب بيستنى لبكرة، والكوتة بترجع مع أول اليوم اللي بعده.",
].join("\f");
const handoutParts = splitDocumentParts(HANDOUT);
const handoutAnswer = documentPartAnswer(handoutParts, HANDOUT_QUESTION);

interface Case {
  case: string;
  question: string;
  /** What the turn carried before this change: the six facts, plus the file as the intake sends it. */
  carried_today: string;
  /** What the turn carries now: nothing, or the entries it is about, or the one part that answers. */
  carried_now: string;
  document_chars?: number;
  document_parts?: number;
  part_label?: string | null;
  part_found?: boolean;
}

const cases: Case[] = [
  { case: "greeting", question: GREETING, carried_today: "", carried_now: "" },
  { case: "company", question: COMPANY_QUESTION, carried_today: "", carried_now: "" },
  {
    case: "handout",
    question: HANDOUT_QUESTION,
    carried_today: HANDOUT,
    carried_now: handoutAnswer.text,
    document_chars: HANDOUT.length,
    document_parts: handoutParts.length,
    part_label: handoutAnswer.part?.label ?? null,
    part_found: handoutAnswer.found,
  },
  {
    case: "document",
    question: DOCUMENT_QUESTION,
    carried_today: document.slice(0, TODAY_DOCUMENT_INLINE),
    carried_now: partAnswer.text,
    document_chars: document.length,
    document_parts: parts.length,
    part_label: partAnswer.part?.label ?? null,
    part_found: partAnswer.found,
  },
];

// The default path, which is the one his messages actually take: identity prompt + persona layer, with
// the reference block the router resolves. Before this change the company, the products and the founder
// were written into that identity prompt, so a greeting carried them.
const defaultPrompt = (block: string) => [
  buildSulyIdentityContext(false, { isOwner: false, name: null }, { canOfferAgentCard: true }).systemPrompt,
  EGYPTIAN_PERSONA_LAYER,
  block,
].filter(Boolean).join("\n\n");

const measured = cases.map((entry) => {
  const block = referenceBlockForTurn(entry.question);
  const nowPrompt = buildPrunedSystemPrompt(block ? [block] : []);
  // The comparison: the same path with the six facts carried, which is what ships today.
  const todayPrompt = buildPrunedSystemPrompt([], { carryFacts: true });
  return {
    ...entry,
    reference_block: block,
    reference_chars: block.length,
    prompt_today: todayPrompt,
    prompt_now: nowPrompt,
    default_prompt_now: defaultPrompt(block),
    default_prompt_chars: defaultPrompt(block).length,
    prompt_today_chars: todayPrompt.length,
    prompt_now_chars: nowPrompt.length,
    turn_today: `${todayPrompt}\n\n${entry.carried_today}`,
    turn_now: `${nowPrompt}\n\n${entry.carried_now}`,
    turn_today_chars: todayPrompt.length + entry.carried_today.length,
    turn_now_chars: nowPrompt.length + entry.carried_now.length,
  };
});

const library = await import("../supabase/functions/_shared/reference_library.ts");
console.log(JSON.stringify({
  library_entries: library.REFERENCE_ENTRIES.length,
  library_chars: library.REFERENCE_ENTRIES.reduce((sum, entry) => sum + entry.body.length, 0),
  cases: measured,
}, null, 2));

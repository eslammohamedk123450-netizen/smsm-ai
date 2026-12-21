// supabase/functions/_shared/refusal_beside_draft_test.ts
//
// Two turns, one gate, opposite answers.
//
// 21 Dec, T7's second half: a turn asked for a draft with no account connected. The draft was written
// from the message in front of her, and `tool_refusal_served` replaced it with «اربط حسابك». The other
// turn - a search for an email - cannot be answered without the account, and there the refusal IS the
// answer. One gate, two shapes, and it was serving the second shape for both.
import { carriesADraft, serveRefusalBesideDraft } from "./refusal_beside_draft.ts";
import { EMPTY_REPLY, PLAIN_FAILURE } from "./plumbing.ts";
import { PRESSURE_ANSWER } from "./turn_failure.ts";

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

const CONNECT = "محتاج تربط حساب جيميل بتاعك الأول عشان أقدر أقرا الإيميلات. اربطه من صفحة الربط اللي هبعتهالك.";

/** What the model wrote for «جهزلي رد على الإيميل ده», before any gate touched it. */
const DRAFT =
  "أهلاً محمد، شكراً على رسالتك. وصلني العرض بتاع يوم ٢٠ ديسمبر، وأنا مهتم أعرف تفاصيل أكتر عن مدة التسليم والسعر النهائي. تحياتي، سولي.";

const TURNS = [
  {
    name: "draft, no account connected",
    content: DRAFT,
    expected: "draft + one sentence",
  },
  {
    name: "search, no account connected",
    content: "",
    expected: "the refusal alone",
  },
  {
    name: "search, and the reply is a placeholder rather than an answer",
    content: EMPTY_REPLY,
    expected: "the refusal alone",
  },
  {
    name: "the plain failure sentence is not a draft either",
    content: PLAIN_FAILURE,
    expected: "the refusal alone",
  },
];

Deno.test("a draft survives the refusal, a turn with nothing to write from does not", () => {
  const served = TURNS.map((turn) => ({ ...turn, got: serveRefusalBesideDraft(turn.content, CONNECT) }));
  const [draft, search, placeholder, plain] = served;

  // The draft is still there, the refusal is beside it, and the person keeps what he asked for.
  assert(draft.got.includes(DRAFT), "the draft was deleted to say 'connect your account'");
  assert(draft.got.includes(CONNECT), "the refusal was not added beside the draft");
  assert(draft.got.trim().endsWith(CONNECT), `the refusal is not the last sentence: ${draft.got}`);
  assert(carriesADraft(draft.content), "the draft is not recognised as a draft");

  // The search turn cannot be answered without the account, so the refusal is the answer.
  for (const turn of [search, placeholder, plain]) {
    assert(turn.got === CONNECT, `${turn.name}: expected the refusal alone, got: ${turn.got}`);
  }
  assert(!carriesADraft(EMPTY_REPLY), "the empty-reply sentence is being read as a draft");
  assert(!carriesADraft(PLAIN_FAILURE), "the plain failure sentence is being read as a draft");
  assert(!carriesADraft(PRESSURE_ANSWER), "the pressure sentence is being read as a draft");
});

Deno.test("a reply that already carries the refusal is not given it twice", () => {
  const already = `${DRAFT}\n\n${CONNECT}`;
  assert(serveRefusalBesideDraft(already, CONNECT) === already, "the refusal was added a second time");
});

Deno.test("the router asks the gate's own question before replacing an answer", async () => {
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  const at = source.indexOf('"tool_refusal_served"');
  assert(at > 0, "the gate is gone from the router");
  const block = source.slice(Math.max(0, at - 1200), at + 1400);
  assert(block.includes("carriesADraft(content)"), "the router does not ask whether the reply carries a draft");
  assert(block.includes("serveRefusalBesideDraft(content, operationalReply)"), "the router does not serve the refusal beside the draft");
  // And the answer that is served is the one that function returned, not the refusal on its own.
  assert(block.includes("content = served;"), "the router still replaces the answer with the refusal");
});

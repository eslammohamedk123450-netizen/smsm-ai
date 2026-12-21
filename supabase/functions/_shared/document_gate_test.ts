// supabase/functions/_shared/document_gate_test.ts
//
// Three paths can carry a file into a turn, and the gate has to see all three.
//
// 21 Dec: it saw one. The row was written only when the `<<solina-file` envelope was in the message, so
// the attachment path (text injected straight into the user message) and the Telegram path (the surface
// folds the file into the message text before the router sees it) wrote nothing. The benchmark turn was
// the attachment path, which is why a file could be read in full and the gate stayed quiet.
//
// Each case below is the shape that path actually produces, taken from the code: the envelope path
// builds `pendingDocument` and a `documentBlock` and puts the block in front of the user message
// (index.ts:1868); the attachment path appends `\n\n[محتوى الملف: name]\n<text>` to the user message
// (index.ts:1394); the Telegram path sends `[محتوى الملف: name]\n<text>` as the message itself
// (telegram-webhook/handler.ts:966 and :981).
import { blockPlacement, documentPromptGate } from "./document_gate.ts";

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

const BLOCK = "[حقيقة عن الملف: التقرير.pdf متخزن عندك ومقروء دلوقتي. لو سأل عن حاجة فيه، جاوب من محتواه.]";

interface Turn {
  name: string;
  facts: Parameters<typeof documentPromptGate>[0];
}

const TURNS: Turn[] = [
  {
    name: "envelope: the router parsed the file and put the block in front of the user message",
    facts: {
      messageText: `ملخص التقرير ده يا سولي <<solina-file {"name":"التقرير.pdf"}>>`,
      envelope: true,
      parsed: true,
      blockChars: BLOCK.length,
      attachmentChars: 0,
      pruned: false,
      promptChars: 21000,
      placement: blockPlacement(`${BLOCK}\n\nملخص التقرير ده يا سولي`, BLOCK.slice(0, 24)),
    },
  },
  {
    name: "attachment: the extracted text was appended to the user message, no block and no envelope",
    facts: {
      messageText: `ملخص التقرير ده يا سولي\n\n[محتوى الملف: التقرير.pdf]\n${"سطر من التقرير\n".repeat(40)}`,
      envelope: false,
      parsed: false,
      blockChars: 0,
      attachmentChars: 800,
      pruned: false,
      promptChars: 21000,
      placement: null,
    },
  },
  {
    name: "telegram: the surface folded the file into the message, so the router sees only text",
    facts: {
      messageText: `[محتوى الملف: التقرير.pdf]\n${"سطر من التقرير\n".repeat(40)}`,
      envelope: false,
      parsed: false,
      blockChars: 0,
      attachmentChars: 0,
      pruned: false,
      promptChars: 21000,
      placement: null,
    },
  },
  {
    name: "no file: an ordinary turn writes no row at all",
    facts: {
      messageText: "صباح الخير يا سولي، عامل إيه؟",
      envelope: false,
      parsed: false,
      blockChars: 0,
      attachmentChars: 0,
      pruned: false,
      promptChars: 21000,
      placement: null,
    },
  },
];

Deno.test("each of the three paths that carries a file writes a row, and the fileless turn does not", () => {
  const rows = TURNS.map((turn) => ({ turn, gate: documentPromptGate(turn.facts) }));
  for (const { turn, gate } of rows.slice(0, 3)) {
    assert(gate.record, `no row on this path: ${turn.name}`);
    const blockChars = Number(/block_chars=(\d+)/.exec(gate.fields)?.[1] ?? -1);
    assert(blockChars > 0, `block_chars is ${blockChars} on this path: ${turn.name}`);
    assert(gate.fields.includes("reached_model=yes"), `the row does not say the file reached the model: ${turn.name}`);
  }
  const fileless = rows[3];
  assert(!fileless.gate.record, `a turn with no file wrote a row: ${fileless.gate.fields}`);
});

Deno.test("the row says where the block is, not whether some prompt contains it", () => {
  const envelope = documentPromptGate(TURNS[0].facts);
  assert(/prompt_has_block=yes@0\+24/.test(envelope.fields), `the offset and length are not in the row: ${envelope.fields}`);
  const attachment = documentPromptGate(TURNS[1].facts);
  // On this path there is no block to place, and the row says so rather than claiming the prompt lacks
  // the file: the text is in the message, and `reached_model=yes` is what says so.
  assert(attachment.fields.includes("prompt_has_block=no@-1+0"), attachment.fields);
  assert(attachment.fields.includes("reached_model=yes"), attachment.fields);
});

Deno.test("a person writing the marker himself is not a file that arrived", () => {
  const typed = documentPromptGate({
    messageText: "كتبت في الرسالة: [محتوى الملف: كذا] عشان أشرحلك المشكلة",
    envelope: false,
    parsed: false,
    blockChars: 0,
    attachmentChars: 0,
    pruned: false,
    promptChars: 21000,
    placement: null,
  });
  assert(!typed.record, `a marker in the middle of a message was read as a file: ${typed.fields}`);
});

Deno.test("the router calls the gate on every path, not behind the envelope condition", async () => {
  // The defect was a condition, so the condition is what this checks: the three inputs must reach the
  // gate, and the gate must be called without the envelope test in front of it.
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  const at = source.indexOf("documentPromptGate({");
  assert(at > 0, "the router does not call the gate");
  const call = source.slice(at, at + 900);
  for (const field of ["messageText", "envelope", "parsed", "blockChars", "attachmentChars", "placement"]) {
    assert(call.includes(`${field}:`), `the gate call does not pass ${field}`);
  }
  // The call and the line that records it, together: the defect was a condition in front of the write,
  // so what is asserted is that the write is gated on the gate's own answer and on nothing else.
  const end = source.indexOf('recordAnswerGate("document_prompt"', at);
  assert(end > at, "the gate's answer is not what decides the row");
  const block = source.slice(at, end + 60);
  assert(block.includes("if (gate.record)"), `the row is not gated on the gate's answer: ${block.slice(-160)}`);
  assert(!block.includes("if (pendingDocument ||"), "the gate is still behind the envelope-only condition");
  assert(source.includes("attachmentDocumentChars = documentText.length"), "the attachment path does not record its text");
});

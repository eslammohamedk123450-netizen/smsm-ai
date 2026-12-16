import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildMinimalChatBody,
  isDirectPathEligible,
  MINIMAL_CHAT_PERSONA,
  userContentFor,
} from "./minimal_chat.ts";
import { routerMessage, type AgentInput } from "./agent.ts";

// Moving files and pictures onto the direct path, pinned from both sides: the plain chat turn must be
// the exact body it was before, and a turn that carries a picture or a file must reach the model with
// that picture or that file in it.

function input(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    userId: "u1",
    userEmail: null,
    conversationId: "c1",
    userMessageId: null,
    history: [{ role: "user", content: "ازيك" }, { role: "assistant", content: "أهلاً بيك" }],
    message: "عامل ايه النهاردة",
    ...overrides,
  } as AgentInput;
}

Deno.test("a plain chat turn builds the same body it built before media existed", () => {
  const body = buildMinimalChatBody(input());
  // The persona is still first, character for character - and the two rules every path must carry
  // follow it, which is why this is startsWith rather than equality: the system message is the persona
  // plus the rules, in that order, and nothing else.
  assert(String(body.messages[0].content).startsWith(MINIMAL_CHAT_PERSONA));
  // String content, not a parts array: the shape the lane measured and the cache reads.
  assertEquals(typeof body.messages.at(-1)!.content, "string");
  assertEquals(body.messages.at(-1)!.content, "عامل ايه النهاردة");
  assertEquals(body.messages.length, 4);
});

Deno.test("a picture reaches the model as the picture, and the words stay his words", () => {
  const dataUrl = "data:image/jpeg;base64,AAAA";
  const turn = input({ message: "الصورة دي", media: { kind: "photo", dataUrl, mimeType: "image/jpeg" } });
  assertEquals(isDirectPathEligible(turn), true, "a picture turn must take the direct path");
  const content = buildMinimalChatBody(turn).messages.at(-1)!.content;
  assert(Array.isArray(content), "a picture turn must send content parts");
  assertEquals(content[0], { type: "text", text: "الصورة دي" });
  assertEquals(content[1], { type: "image_url", image_url: { url: dataUrl } });
});

Deno.test("a picture with no caption is still a turn", () => {
  const turn = input({
    message: "",
    media: { kind: "photo", dataUrl: "data:image/jpeg;base64,AAAA", mimeType: "image/jpeg" },
  });
  assertEquals(isDirectPathEligible(turn), true);
  const content = userContentFor(turn);
  assert(Array.isArray(content));
  assertEquals(content[0], { type: "text", text: "" });
});

Deno.test("a file arrives as its name, its size and three samples from across it", () => {
  const lines = [
    "صفحة العنوان لكتاب إدارة الأعمال", // title page: filtered by length? it is long enough, so it may be picked
  ];
  const body: string[] = [];
  for (let i = 1; i <= 40; i++) body.push(`سطر رقم ${i} وفيه كلام عن الإدارة والتكلفة والقرار`);
  const text = body.join("\n");
  const turn = input({
    message: "الملف ده",
    media: { kind: "document", name: "كتاب إدارة الأعمال.pdf", text, pages: 312, documentId: "doc-9" },
  });
  assertEquals(isDirectPathEligible(turn), true, "a file turn must take the direct path");
  const content = buildMinimalChatBody(turn).messages.at(-1)!.content;
  assert(typeof content === "string");
  // His words, then the facts.
  assert(content.startsWith("الملف ده"), content);
  assert(content.includes("مش للعرض"), content);
  assert(content.includes("كتاب إدارة الأعمال.pdf"), content);
  assert(content.includes("عدد الصفحات: 312"), content);
  // Three samples from across the file, inside the notes and never on their own as a report. This
  // turn passes no page samples, so the lines come from the text itself.
  assert(content.includes("من الأول:"), content);
  assert(content.includes("من النص:"), content);
  assert(content.includes("من الآخر:"), content);
  // From near the start, the middle and the end: three different places in the file.
  assert(content.includes("سطر رقم 3 "), content);
  assert(content.includes("سطر رقم 21 "), content);
  assert(content.includes("سطر رقم 37 "), content);
  // Tight cap on each sample, and never the whole file.
  for (const sample of content.split("\n").filter((line) => line.startsWith("من"))) {
    assert(sample.length < 160, sample);
  }
  assert(!content.includes("<<solina-file"));
  assert(content.includes("solina-doc:doc-9"));
  // The router path still receives the whole envelope: it is the path that stores and indexes it.
  assert(routerMessage(turn).includes('<<solina-file name="كتاب إدارة الأعمال.pdf">>'));
  assertEquals(lines.length, 1);
});

Deno.test("a text file has no pages, and the line does not claim any", () => {
  const turn = input({
    message: "",
    media: { kind: "document", name: "notes.md", text: "سطر أول فيه كلام\nسطر تاني فيه كلام أكتر", pages: null },
  });
  const content = userContentFor(turn);
  assert(typeof content === "string");
  assert(content.includes("notes.md"), content);
  assert(!content.includes("صفحة"), content);
});

Deno.test("a file with no text travels as its facts, never as an empty envelope", () => {
  const turn = input({
    message: "",
    media: { kind: "document", name: "كتاب إدارة الأعمال.pdf", text: "", reason: "no_text_layer" },
  });
  assertEquals(isDirectPathEligible(turn), true);
  const content = userContentFor(turn);
  assert(typeof content === "string");
  assert(content.includes("كتاب إدارة الأعمال.pdf"), content);
  assert(content.includes("0 حرف"), content);
  assert(!content.includes("<<solina-file"), content);
  // And the router path is handed the same facts, not an empty envelope it would write down as nothing.
  assertEquals(routerMessage(turn), content);
});

Deno.test("a file too big to keep whole says so, and the cap is sized to a book", async () => {
  const { MAX_DOCUMENT_PARTS } = await import("../_shared/document_store.ts");
  // A thousand-page Arabic book is about 1,800,000 characters: 1,500 parts at 1,200 each. The cap is
  // a safety net above that, not a limit on a book.
  assert(MAX_DOCUMENT_PARTS >= 1500, `cap ${MAX_DOCUMENT_PARTS} cannot hold a thousand-page book`);
  const turn = input({
    message: "",
    media: {
      kind: "document",
      name: "كتاب كبير.pdf",
      text: "سطر فيه كلام عن الإدارة والتكلفة والقرار\n".repeat(20),
      pages: 500,
      documentId: "doc-9",
      truncated: true,
    },
  });
  const content = userContentFor(turn);
  assert(typeof content === "string");
  // The facts carry the cut, so she can tell him rather than summarise the front and call it the book.
  assert(content.includes("أطول من اللي أقدر أقراه"), content);
});

Deno.test("the opening carries the file's own page count and three places in it", async () => {
  const { documentOpeningLine } = await import("../_shared/document_store.ts");
  const line = documentOpeningLine({
    name: "كتاب إدارة الأعمال.pdf",
    chars: 400_000,
    text: "نص مقروء",
    pages: 312,
    pagesRead: 220,
    samples: [
      { page: 1, text: "مقدمة الكتاب عن الإدارة" },
      { page: 156, text: "الفصل السابع عن القرار" },
      { page: 312, text: "الخاتمة والمراجع" },
    ],
  });
  // The file's own count, never the number of pages that were read.
  assert(line.includes("عدد الصفحات: 312"), line);
  // A partial read says it is partial, and says of what.
  assert(line.includes("اتقرأ 220 منها"), line);
  // Three different places, each with its page - inside the notes, not in what he reads.
  assert(line.includes("من الأول (صفحة 1)"), line);
  assert(line.includes("من النص (صفحة 156)"), line);
  assert(line.includes("من الآخر (صفحة 312)"), line);
  // The notes are marked as notes, and she is told what to say and what not to show.
  assert(line.includes("مش للعرض"), line);
  assert(line.includes("متعرضيش الملاحظات"), line);
  // And a three-hundred-page book can never be described as forty pages.
  const whole = documentOpeningLine({
    name: "كتاب.pdf",
    chars: 900_000,
    text: "نص",
    pages: 312,
    pagesRead: 312,
    samples: [{ page: 1, text: "بداية" }],
  });
  assert(!whole.includes("عدد الصفحات: 40"), whole);
  assert(whole.includes("عدد الصفحات: 312"), whole);
});

Deno.test("accepting the offer is the model's reading of the conversation, not a word list", async () => {
  const { readsAsAcceptance } = await import("./minimal_chat.ts");
  const answerWith = (word: string) =>
    (() => Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: word } }] }), { status: 200 }))) as never;
  // Every way he might take the offer is the same answer to the model, and none of them is matched here.
  for (const his of ["لخصه", "يلا", "خليها بسرعة", "ماشي اعملها"]) {
    assertEquals(
      await readsAsAcceptance(answerWith("YES"), "https://x/chat/completions", "k", "تحب ألخصه؟", his),
      true,
      his,
    );
  }
  // A different request, or a refusal, is not the offer.
  assertEquals(
    await readsAsAcceptance(answerWith("NO"), "https://x/chat/completions", "k", "تحب ألخصه؟", "لأ شكرًا"),
    false,
  );
  // A broken call is NO: work nobody asked for spends his budget.
  const broken = (() => Promise.resolve(new Response("nope", { status: 500 }))) as never;
  assertEquals(await readsAsAcceptance(broken, "https://x/chat/completions", "k", "عرض", "لخصه"), false);
});

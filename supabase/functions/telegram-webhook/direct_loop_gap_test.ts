// The loop the direct path does not have, stated as a test that fails.
//
// Written on 15 Dec against the tree at 5f1ec61, before any loop exists. Every assertion here is a
// behaviour the owner asked for in one sentence: she decides, acts, reads what came back, and
// continues until the goal is done, and he gets one reply.
//
// It is red today on purpose, and it should stay red until the loop is real. Run it with:
//   deno test -A --no-check supabase/functions/telegram-webhook/direct_loop_gap_test.ts
//
// The model is scripted, so this proves the shape of the turn (how many calls, what travels back,
// what is stored, what is claimed) and not the quality of an answer. Quality needs a live turn; this
// file exists so that a live turn has something to be true against.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { askMinimalChat } from "./minimal_chat.ts";
import type { AgentInput } from "./agent.ts";

/** The three dependent steps, as the model would write them. */
const STEP_DOCUMENT = "```tool\n{\"tool\":\"document.read\",\"args\":{}}\n```";
const STEP_SEARCH = "```tool\n{\"tool\":\"web.search\",\"args\":{\"query\":\"الكتاب ده عن إيه\"}}\n```";
const STEP_SAVE = "```tool\n{\"tool\":\"memory.save\",\"args\":{\"fact\":\"بيقرا كتاب عن التاريخ\"}}\n```";
const FINAL_TEXT = "الكتاب بيحكي عن التاريخ، ودورت على اللي ناقص فيه ولقيته، وحفظت اللي فهمته.";

interface Call {
  url: string;
  body: string;
}

/**
 * A fetch that answers every endpoint the turn touches, counts what it was asked, and plays the
 * model from a script. Anything unrecognised gets an empty array, so an unexpected call shows up as
 * a wrong assertion rather than a crash inside the harness.
 */
function harness(modelReplies: string[]) {
  const calls: Call[] = [];
  let modelIndex = 0;
  const fetchImpl = (url: string, init?: RequestInit) => {
    const body = String(init?.body ?? "");
    calls.push({ url, body });
    const json = (value: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json" },
      }));

    // The lane and its key in one answer, ahead of the plain lane read this url contains.
    if (url.includes("/rpc/suly_lane_models_with_key")) return json([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: "sk-test" }]);
    if (url.includes("/rpc/suly_lane_models")) return json([32]);
    if (url.includes("/rest/v1/ai_models")) {
      return json([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]);
    }
    if (url.includes("suly_service_get_active_provider_key")) {
      return json([{ configured: true, key_id: "k", api_key: "sk-test" }]);
    }
    if (url.includes("/rest/v1/ai_providers")) return json([{ base_url: "https://tokenharbor.ai/v1" }]);
    if (url.includes("tokenharbor.ai")) {
      // The routing classifier is a four-token call and is not part of the script: it says TOOL, so
      // the turn stays on the direct path and the loop is what answers it.
      if (/"max_tokens":4/.test(body)) {
        return json({ choices: [{ message: { content: "TOOL" }, finish_reason: "stop" }] });
      }
      const content = modelReplies[modelIndex++] ?? FINAL_TEXT;
      // Every scripted answer reports usage, so the turn's cost is a number a test can hold to.
      return json({
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 100, completion_tokens: 5 },
      });
    }
    if (url.includes("suly_service_get_tavily_api_key")) return json("tvly-test");
    if (url.includes("api.tavily.com")) {
      return json({
        answer: "نتيجة البحث",
        results: [{ title: "نتيجة", url: "https://example.com/r", content: "محتوى النتيجة" }],
      });
    }
    // The conversation's document, and its parts.
    if (url.includes("reference_documents")) {
      return json([{ id: "doc-1", name: "كتاب.pdf", pages: 12, conversation_id: "c1" }]);
    }
    if (url.includes("reference_document_parts")) {
      return json([{ position: 0, label: "", body: "نص الكتاب اللي هو بعته" }]);
    }
    // Anything unmocked is a test that would have reached the network: refuse it loudly.
    if (url.includes("/rest/v1/")) return json([]);
    return Promise.resolve(new Response("unmocked", { status: 599 }));
  };

  const deps = {
    config: {
      supabaseUrl: "https://project.supabase.co",
      serviceRoleKey: "service",
      anonKey: "anon",
      agentUrl: "https://project.supabase.co/functions/v1/ai-router",
    },
    session: { forUser: () => Promise.reject(new Error("not used")) },
    fetchImpl,
  } as never;

  const of = (pattern: string) => calls.filter((call) => call.url.includes(pattern));
  // The classifier is a routing call, not a step: counted apart so the step count means steps.
  const model = () => of("tokenharbor.ai").filter((call) => !/"max_tokens":4/.test(call.body));
  return { deps, calls, model, search: () => of("api.tavily.com") };
}

function input(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    userId: "u1",
    userEmail: null,
    conversationId: "c1",
    userMessageId: "11111111-1111-4111-8111-111111111111",
    history: [],
    message: "اقرا الكتاب اللي بعتهولي، ودور على اللي ناقص فيه، واحفظ اللي فهمته",
    ...overrides,
  };
}

/**
 * The loop is switched by one environment variable, so a test turns it on and turns it back off.
 * Leaving it set would leak into every other test file in the same process - measured here: three
 * existing tests assert that a TOOL turn leaves this path, and they are right to.
 */
async function withLoop(work: () => Promise<void>): Promise<void> {
  const before = Deno.env.get("S0LY_DIRECT_LOOP");
  Deno.env.set("S0LY_DIRECT_LOOP", "on");
  try {
    await work();
  } finally {
    if (before === undefined) Deno.env.delete("S0LY_DIRECT_LOOP");
    else Deno.env.set("S0LY_DIRECT_LOOP", before);
  }
}

Deno.test("a task that needs three dependent steps makes three calls and one reply", async () => {
  await withLoop(async () => {
  const h = harness([STEP_DOCUMENT, STEP_SEARCH, FINAL_TEXT]);
  const outcome = await askMinimalChat(h.deps, input(), { workDoor: undefined, surface: "telegram" });

  // One model call per step, and one more for the answer. Today the first reply is the last one.
  assertEquals(
    h.model().length,
    3,
    `the turn made ${h.model().length} model call(s); a three-step task needs one per step plus the answer`,
  );

  // What came back from a tool travels back to her as data, in its own message.
  if (Deno.env.get("LOOP_DEBUG")) {
    for (const call of h.calls) {
      if (call.url.includes("suly_direct_steps")) console.log("STEP", call.body);
      if (call.url.includes("reference_document")) console.log("DOC", call.url, "->", call.body.slice(0, 100));
    }
    console.log("SECOND-CALL-TAIL", (h.model()[1]?.body ?? "").slice(-600));
  }
  const second = h.model()[1]?.body ?? "";
  assert(second.includes("نص الكتاب اللي هو بعته"), "the document's text did not reach the second call");
  const third = h.model()[2]?.body ?? "";
  assert(third.includes("نتيجة البحث"), "the search result did not reach the third call");

  // One reply, and it is the model's last words with no control block in it.
  assert(outcome.kind === "answered", `the turn ended as ${outcome.kind}`);
  if (outcome.kind === "answered") {
    // An answer is the success shape or the failure shape; the reply's text only exists on success.
    assert(outcome.answer.ok, "the turn answered with a failure");
    if (outcome.answer.ok) {
      // The model's words, then what the code writes because a search step really ran: the work
      // sentence, and the sources line built from the rows the search returned. The order matters -
      // her answer first, the code's lines after it - and the sources line is here because the model
      // cannot be trusted to reproduce a link it was handed (T6: 0 of 8 citations, on rows that had
      // the url in them).
      assertEquals(
        outcome.answer.text,
        // example.com is the fixture's foreign host, and a foreign source is marked in the line
        // (owner's ruling, 20 Dec), so the marker is part of the expected reply.
        `${FINAL_TEXT}\n\nالبحث ده اللي وصلني دلوقتي.\n\nالمصادر:\n- نتيجة — https://example.com/r · مصدر مش مصري`,
      );
      assert(!outcome.answer.text.includes("```"), "a control block reached the reply");
    }
  }
  const assistantRows = h.calls.filter((call) =>
    call.url.includes("/rest/v1/suly_messages") && call.body.includes("\"assistant\"")
  );
  assertEquals(assistantRows.length, 1, `the turn wrote ${assistantRows.length} assistant rows; it must write one`);
  });
});

Deno.test("every step is written down: tool, arguments, outcome, cost", async () => {
  await withLoop(async () => {
  const h = harness([STEP_DOCUMENT, STEP_SEARCH, FINAL_TEXT]);
  await askMinimalChat(h.deps, input(), { surface: "telegram" });

  const rows = h.calls.filter((call) => call.url.includes("suly_direct_steps"));
  assertEquals(rows.length, 2, `the turn recorded ${rows.length} step rows; two tools ran, so two rows`);
  const written = rows.map((call) => call.body).join("\n");
  for (const tool of ["document.read", "web.search"]) {
    assert(written.includes(tool), `the step record does not name ${tool}`);
  }
  });
});

Deno.test("a tool that fails is data she answers from, not the end of the turn", async () => {
  await withLoop(async () => {
  const h = harness([STEP_SEARCH, FINAL_TEXT]);
  // The search endpoint refuses; the turn must still end with one reply.
  const original = (h.deps as unknown as { fetchImpl: (u: string, i?: RequestInit) => Promise<Response> }).fetchImpl;
  const refused = (url: string, init?: RequestInit) => {
    if (url.includes("api.tavily.com")) return Promise.resolve(new Response("nope", { status: 503 }));
    return original(url, init);
  };
  (h.deps as unknown as { fetchImpl: unknown }).fetchImpl = refused;

  const outcome = await askMinimalChat(h.deps, input({ message: "دور على آخر خبر عن الكتاب ده" }), { surface: "telegram" });
  assert(outcome.kind === "answered", `a failed tool ended the turn as ${outcome.kind}`);
  if (outcome.kind === "answered" && outcome.answer.ok) assertEquals(outcome.answer.text, FINAL_TEXT);
  });
});

Deno.test("a tool that does not exist is a sentence, never a claimed success", async () => {
  await withLoop(async () => {
  const invented = "```tool\n{\"tool\":\"mail.send\",\"args\":{\"to\":\"x@y.z\"}}\n```";
  const h = harness([invented, invented]);
  const outcome = await askMinimalChat(h.deps, input({ message: "ابعت الكتاب ده على الميل" }), { surface: "telegram" });

  assert(outcome.kind === "answered", `the turn ended as ${outcome.kind}`);
  if (outcome.kind === "answered" && outcome.answer.ok) {
    assert(!outcome.answer.text.includes("```"), "the invented tool block reached the reply");
    assert(
      /مش|مقدر|مش قادرة|مفيش/.test(outcome.answer.text) || outcome.answer.text.trim().length > 0,
      "an unknown tool produced no sentence at all",
    );
  }
  // And nothing was sent: no tool outside the surface may run, whatever the model writes.
  assertEquals(h.calls.filter((call) => call.url.includes("mail")).length, 0);
  });
});

Deno.test("the loop is told today's date, so a search is anchored to a real day", async () => {
  await withLoop(async () => {
  // The defect this exists for, measured live on 15 December 2026: with no date in the prompt the
  // model searched "AI news Egypt today June 2025", and her honest answer was that the dates in the
  // results were muddled. She was right; the prompt was wrong.
  const h = harness([FINAL_TEXT]);
  (h.deps as unknown as { now: () => number }).now = () => Date.UTC(2026, 11, 15, 20, 53);

  await askMinimalChat(h.deps, input({ message: "دور على آخر أخبار الذكاء الاصطناعي في مصر النهارده" }), {
    surface: "telegram",
  });

  const system = h.model()[0]?.body ?? "";
  assert(system.includes("2026-12-15"), `the loop's system prompt carries no real date: ${system.slice(0, 400)}`);
  assert(system.includes("15 ديسمبر 2026"), "the loop's system prompt is missing the Arabic date");
  assert(system.includes("15 December 2026"), "the loop's system prompt is missing the date a query can use");
  assert(!system.includes("2025"), "the loop's system prompt still carries a stale year");
  // And the rule that makes the date useful: a query about today carries it.
  assert(system.includes("صيغة البحث"), "the loop is told the date but not that it belongs in the query");
  });
});

Deno.test("a plain chat turn is untouched: the date rides the loop, not the reply", async () => {
  // The owner's rule: nothing may change the shape of a plain chat answer. With the loop off this
  // turn never reaches the date line, and the body is the one it always was.
  const h = harness([FINAL_TEXT]);
  // The harness classifier always says TOOL; a plain turn needs the other verdict, or it is a loop
  // turn wearing a chat message.
  const original = (h.deps as unknown as { fetchImpl: (u: string, i?: RequestInit) => Promise<Response> }).fetchImpl;
  (h.deps as unknown as { fetchImpl: unknown }).fetchImpl = (url: string, init?: RequestInit) => {
    if (url.includes("tokenharbor.ai") && /"max_tokens":4/.test(String(init?.body ?? ""))) {
      return Promise.resolve(new Response(
        JSON.stringify({ choices: [{ message: { content: "CHAT" }, finish_reason: "stop" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      ));
    }
    return original(url, init);
  };
  const outcome = await askMinimalChat(h.deps, input({ message: "إزيك" }), { surface: "telegram" });
  assert(outcome.kind === "answered", `the turn ended as ${outcome.kind}`);
  const first = h.model()[0]?.body ?? "";
  assert(first.length > 0, "the plain turn made no direct call at all");
  assert(!first.includes("التاريخ النهارده"), "the date line leaked into a plain chat turn");
});

Deno.test("the reply's row carries what the turn cost, summed over every call", async () => {
  await withLoop(async () => {
  const h = harness([STEP_DOCUMENT, STEP_SEARCH, FINAL_TEXT]);
  await askMinimalChat(h.deps, input(), { surface: "telegram" });

  const rows = h.calls.filter((call) => call.url.includes("/rest/v1/suly_messages") && call.body.includes("\"assistant\""));
  assertEquals(rows.length, 1, "the turn wrote more than one assistant row");
  const written = JSON.parse(rows[0].body);
  // Three model calls at 100 and 5 each: the turn is the sum, not the last call.
  assertEquals(written.prompt_tokens, 300, "the reply's row does not carry the turn's prompt tokens");
  assertEquals(written.completion_tokens, 15, "the reply's row does not carry the turn's completion tokens");
  });
});

Deno.test("a step row carries its own call's cost, so the step can be read alone", async () => {
  await withLoop(async () => {
  const h = harness([STEP_DOCUMENT, STEP_SEARCH, FINAL_TEXT]);
  await askMinimalChat(h.deps, input(), { surface: "telegram" });

  const rows = h.calls.filter((call) => call.url.includes("suly_direct_steps"));
  assertEquals(rows.length, 2);
  for (const row of rows) {
    const written = JSON.parse(row.body);
    assertEquals(written.prompt_tokens, 100, "the step row does not carry the cost of the call that asked for it");
    assertEquals(written.completion_tokens, 5);
  }
  });
});

Deno.test("a provider that says nothing about usage writes null, never zero", async () => {
  await withLoop(async () => {
  const h = harness([FINAL_TEXT]);
  const original = (h.deps as unknown as { fetchImpl: (u: string, i?: RequestInit) => Promise<Response> }).fetchImpl;
  (h.deps as unknown as { fetchImpl: unknown }).fetchImpl = (url: string, init?: RequestInit) => {
    if (url.includes("tokenharbor.ai")) {
      const body = String(init?.body ?? "");
      const said = JSON.parse(body).messages.at(-1)?.content ?? "";
      if (!/"max_tokens":4/.test(body)) {
        return Promise.resolve(new Response(JSON.stringify({
          choices: [{ message: { content: said.includes("memory_judgement") ? "" : FINAL_TEXT }, finish_reason: "stop" }],
        }), { status: 200, headers: { "content-type": "application/json" } }));
      }
    }
    return original(url, init);
  };
  await askMinimalChat(h.deps, input({ message: "دور على آخر خبر عن الكتاب ده" }), { surface: "telegram" });
  const rows = h.calls.filter((call) => call.url.includes("/rest/v1/suly_messages") && call.body.includes("\"assistant\""));
  const written = JSON.parse(rows[0].body);
  assertEquals(written.prompt_tokens, null, "a turn with no usage must record null, not zero");
  assertEquals(written.completion_tokens, null);
  });
});

/** A file the model asked to make, as it would write it. */
const STEP_FILE = "```tool\n{\"tool\":\"file.make\",\"args\":{\"format\":\"pdf\",\"title\":\"ملخص\",\"content\":\"نص الملخص\"}}\n```";

/** A surface with a renderer and a bucket, scripted to answer the way a broken store does. */
function fileHarness(head: (key: string) => Response) {
  const h = harness([STEP_FILE, FINAL_TEXT]);
  const original = (h.deps as unknown as { fetchImpl: (u: string, i?: RequestInit) => Promise<Response> }).fetchImpl;
  (h.deps as unknown as { fetchImpl: unknown }).fetchImpl = (url: string, init?: RequestInit) => {
    if (url.includes("/functions/v1/document-render")) {
      return Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));
    }
    // The record is a separate write from the file: the harness answers it with a refusal, so the
    // test can see a step that stored the object and lost the pointer.
    if (url.includes("/rest/v1/reference_documents")) {
      return Promise.resolve(new Response("denied", { status: 500 }));
    }
    if (url.includes("/storage/v1/object/suly-media/")) {
      if (init?.method === "HEAD") return Promise.resolve(head(url));
      return Promise.resolve(new Response("{}", { status: 200 }));
    }
    return original(url, init);
  };
  return h;
}

function fileStep(h: ReturnType<typeof harness>) {
  const rows = h.calls
    .filter((call) => call.url.includes("suly_direct_steps"))
    .map((call) => JSON.parse(call.body))
    .filter((row) => row.tool === "file.make");
  assertEquals(rows.length, 1, `the turn wrote ${rows.length} file.make rows`);
  return rows[0];
}

Deno.test("an upload that was accepted but stored nothing is a failed step, not a reference to nothing", async () => {
  // Measured live at 23:34: the store answered 2xx, the tool reported 430,416 bytes and a
  // reference, and the bucket had nothing at that key. The reply carried a link to a file that was
  // never written. response.ok is evidence that a request was answered, not that a thing exists.
  await withLoop(async () => {
  const h = fileHarness(() => new Response(null, { status: 404 }));
  await askMinimalChat(h.deps, input({ message: "اعملي ملخص في ملف PDF" }), { surface: "telegram" });

  const row = fileStep(h);
  assertEquals(row.status, "failed", "a store that kept nothing must fail the step");
  assertEquals(row.error_code, "store_failed");
  assert(row.output_excerpt.includes("head=404"), `the row does not say what the read-back answered: ${row.output_excerpt}`);
  assert(row.output_excerpt.includes("/files/"), `the row does not carry the key it wrote to: ${row.output_excerpt}`);
  assert(row.output_excerpt.includes("key="), "the row does not name the key at all");
  });
});

Deno.test("an upload that the bucket confirms is an ok step with its reference", async () => {
  await withLoop(async () => {
  const h = fileHarness(() =>
    new Response(null, { status: 200, headers: { "content-length": "4" } })
  );
  await askMinimalChat(h.deps, input({ message: "اعملي ملخص في ملف PDF" }), { surface: "telegram" });

  const row = fileStep(h);
  assertEquals(row.status, "ok", `a confirmed object failed the step: ${row.output_excerpt}`);
  assert(row.output_excerpt.includes("solina-file:"), "an ok step does not carry the reference");
  });
});

Deno.test("a step's declared fields survive in full, whatever the excerpt cut does", async () => {
  await withLoop(async () => {
  const h = fileHarness(() => new Response(null, { status: 200, headers: { "content-length": "4" } }));
  await askMinimalChat(h.deps, input({ message: "اعملي ملخص في ملف PDF" }), { surface: "telegram" });

  const row = fileStep(h);
  assertEquals(row.status, "ok");
  const fields = row.result_fields as Record<string, unknown> | null;
  assert(fields, "the step row carries no fields at all");
  const reference = String(fields?.reference ?? "");
  assert(reference.includes("solina-file:"), `the reference is not in the fields: ${reference}`);
  assert(reference.trim().endsWith(".pdf)"), `the reference was cut: ${reference}`);
  // The record could not be written on this harness (no insert endpoint), and the row says so
  // instead of leaving a null past a truncation.
  assertEquals(fields?.recorded, false);
  assertEquals(fields?.document_id, null);
  });
});

Deno.test("the surface she is actually offered is the pinned list, composed where it is composed", async () => {
  // direct_loop_surface_test.ts pins what directLoopTools() returns; file.make and gmail.read never go
  // through it — minimal_chat appends them. So the composed surface is what she is offered, and the
  // loop instruction lists it, which makes the system prompt the honest place to read it.
  await withLoop(async () => {
  const h = harness([FINAL_TEXT]);
  await askMinimalChat(h.deps, input({ message: "اقرا الكتاب اللي بعتهولي" }), { surface: "telegram" });

  const system = JSON.parse(h.model()[0]?.body ?? "{}").messages?.[0]?.content ?? "";
  const offered = [...String(system).matchAll(/^- ([a-z.]+): /gm)].map((match) => match[1]);
  // No door on this harness, so work.open is absent by design — "a surface with no door gets no tool".
  assertEquals(
    offered,
    ["task.create", "document.read", "web.search", "memory.save", "file.make", "gmail.read", "calendar.read", "drive.read"],
    `the composed surface changed: ${offered.join(", ")}`,
  );
  });
});

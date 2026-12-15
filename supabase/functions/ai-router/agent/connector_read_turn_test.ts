// supabase/functions/ai-router/agent/connector_read_turn_test.ts
//
// The substitute for a live mailbox turn, which is the one thing the connector change was never
// tested against. Every part of the read is the production one: the tool's own schema and its
// validation, `runComposioReadOnlyTask`, the vendor's Gmail row shape, the row mapping in
// `_shared/composio.ts`, `connectorReadLanded`, and the staged loop that carries a tool result into
// the answer. The two things stubbed are the vendor's HTTP and the model.
//
// The model is stubbed as a reader rather than as a writer: on the report stage it copies the sender
// and the subject out of the tool evidence it was given. That is deliberate. If the row mapping drops
// the sender or the subject, the reader has nothing to copy and the answer cannot name them, which is
// exactly the failure this test exists to catch. A canned answer string would pass through any
// mapping, so it would prove nothing.
//
// The four assertions the review was asked to hold:
//   1. a tool step ran and is recorded as an observation,
//   2. the answer names the sender,
//   3. the answer names the subject,
//   4. the count that reached the vendor is the count the tool call carried.
//
// Not asserted, because no unit test can: whether a real model phrases the answer well. That is what
// the live turn is for, and it stays unproven until one runs.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runStagedLoop, type LiveSkill, type LoopModel, type SkillSurface } from "./staged_loop.ts";
import { getRegisteredTool, validateToolInput } from "./tool_registry.ts";
import { connectorReadLanded } from "../read_landed.ts";
import { shapedConnectorRecords, type ComposioToolkitKey } from "../../_shared/composio.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";

const ctx = { supabase: {}, userId: "user-1" } as unknown as SkillContext;

/** Two messages in the shape the vendor actually sends, including the fields the mapping got wrong. */
const MAILBOX = [
  {
    // The 13 Dec shape: the subject and the body live inside `preview`, the date under
    // `messageTimestamp`, and nothing else in the row is a field name the alias table knows.
    messageId: "18f0a1",
    threadId: "18f0a1",
    messageTimestamp: "2026-12-15T07:12:00Z",
    sender: "Nour Adel <nour.adel@example.com>",
    preview: { subject: "عقد الشقة", body: "أهلاً سمسم، الملف اللي بعتّه وصل." },
    labelIds: ["INBOX"],
  },
  {
    // The other shape: `from` instead of `sender`, a top-level subject, and a `messageText` that the
    // vendor leaves empty on most messages - it must not shadow anything.
    messageId: "18f0b2",
    threadId: "18f0b2",
    messageTimestamp: "2026-12-14T19:40:00Z",
    from: "Ahmed Samir <ahmed@example.org>",
    subject: "فاتورة الكهرباء",
    messageText: "",
  },
];

type Executed = { text?: string; arguments?: unknown };

/**
 * The vendor, stubbed at the three calls the read path makes: the account list, the tool catalog, and
 * the execution. The execution body is kept, because the count the vendor is asked for travels inside
 * its `text` - that is the whole point of the fourth assertion.
 */
function vendor(rows: unknown[] = MAILBOX): { fetch: typeof fetch; executed: Executed[] } {
  const executed: Executed[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const stub = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    if (url.includes("/v3.1/connected_accounts")) {
      return json({ items: [{ id: "ca-gmail-1", toolkit: { slug: "gmail" }, status: "ACTIVE", is_disabled: false }] });
    }
    if (/\/v3\.1\/tools\/execute\//.test(url)) {
      executed.push(init.body ? JSON.parse(String(init.body)) as Executed : {});
      return json({ successful: true, data: { messages: rows } });
    }
    if (url.includes("/v3.1/tools")) {
      return json({ items: [{ slug: "GMAIL_FETCH_EMAILS", tags: ["readOnlyHint"] }] });
    }
    return json({ error: "unexpected call" });
  };
  return { fetch: stub as unknown as typeof fetch, executed };
}

const READ: LiveSkill = {
  id: "gmail.search",
  description: "يقرا من صندوق بريده.",
  effect: "read",
  tier: "act",
};

/** A surface whose one skill is the real read, mapped by the real row mapper. */
function surface(options: { query?: string; limit?: number } = {}): {
  skills: SkillSurface;
  records: Array<Record<string, string>>;
  landed: () => boolean;
} {
  const state = { records: [] as Array<Record<string, string>>, landed: false };
  const skills: SkillSurface = {
    live: () => [READ],
    async run(id: string, input: Record<string, unknown>): Promise<SkillResult> {
      if (id !== READ.id) return { ok: false, text: "unknown skill" };
      const { runComposioReadOnlyTask, hasVerifiableComposioReadResult } = await import("../../_shared/composio.ts");
      const outcome = await runComposioReadOnlyTask("key", "user-1", "gmail" as ComposioToolkitKey, "آخر إيميل جالي", {
        query: options.query,
        limit: options.limit,
      });
      if ("unavailable" in outcome) return { ok: false, text: `unavailable:${outcome.unavailable}` };
      const result = outcome.result;
      // The same two checks the executor makes before it counts a read as landed.
      const step = { status: "executed", toolkit: "gmail", tool: outcome.toolSlug, result };
      state.landed = hasVerifiableComposioReadResult(result) && connectorReadLanded("connected_app.read", step);
      state.records = shapedConnectorRecords("gmail", "آخر إيميل جالي", result);
      const text = state.records
        .map((row) => `من: ${row.sender ?? "غير معروف"} | الموضوع: ${row.title ?? "غير معروف"}`)
        .join("\n");
      return { ok: true, text, data: { records: state.records } };
    },
  };
  return { skills, get records() { return state.records; }, landed: () => state.landed };
}

/** A model that plans the read, then answers by copying what the tool evidence actually carried. */
function reader(): LoopModel {
  return async (call) => {
    if (call.stage === "understand") return '{"goal":"يقرا آخر إيميل","clarification":"","integration":"gmail"}';
    if (call.stage === "plan") {
      return '{"steps":[{"kind":"skill","skill":"gmail.search","input":{},"why":"يقرا الصندوق"}]}';
    }
    if (call.stage === "report") {
      const seen = call.messages.map((message) => message.content).join("\n");
      const sender = /من:\s*([^|\n]+)/u.exec(seen)?.[1]?.trim();
      const subject = /الموضوع:\s*([^|\n]+)/u.exec(seen)?.[1]?.trim();
      // Nothing in the evidence, nothing to say: the answer must not invent a sender.
      if (!sender || !subject) return "مش لاقي إيميل.";
      return `آخر إيميل من ${sender}، موضوعه «${subject}».`;
    }
    return "{}";
  };
}

Deno.test("the schema accepts the empty search phrase its own description asks for", () => {
  const tool = getRegisteredTool("connected_app.read");
  assert(tool, "connected_app.read is not registered");
  // The description tells the model to leave the phrase empty when it is not clear, so the empty
  // string has to be a valid call. It was not: `minLength: 1` refused it, and the executor throws
  // `tool_not_registered_or_invalid_input` before the read path's own fallback can run.
  assertEquals(validateToolInput(tool, { toolkit: "gmail", query: "", limit: 3 }), true, "an empty query is accepted");
  assertEquals(validateToolInput(tool, { toolkit: "gmail", query: "عقد الشقة", limit: 3 }), true, "a filled query is accepted");
  assertEquals(validateToolInput(tool, { toolkit: "gmail" }), true, "the app alone is accepted");
  assertEquals(validateToolInput(tool, { limit: 3 }), false, "a call with no app is refused");
});

Deno.test("a stubbed mailbox turn: a step runs, and the answer names the sender and the subject", async () => {
  const vendorStub = vendor();
  const original = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = vendorStub.fetch;
  try {
    const mailbox = surface({ limit: 3 });
    const result = await runStagedLoop({
      request: "آخر إيميل جالي إيه؟ من مين؟",
      skills: mailbox.skills,
      model: reader(),
      skillContext: ctx,
    });

    assertEquals(result.status, "answered", `expected an answer, got ${result.status}/${result.reason ?? ""}`);
    // 1. A tool step ran, and it is recorded as an observation rather than as a claim.
    assertEquals(result.ledger.length, 1, "no tool step was recorded");
    assertEquals(result.ledger[0].status, "observed", "the step was not recorded as observed");
    assertEquals(mailbox.landed(), true, "the read did not count as landed");
    // 2 and 3. The answer names who sent it and what it is about, from the mapped rows.
    assert(result.answer.includes("nour.adel@example.com"), `the answer lost the sender: ${result.answer}`);
    assert(result.answer.includes("عقد الشقة"), `the answer lost the subject: ${result.answer}`);
    // The second message keeps its own sender and subject too, so the mapping is not reading only
    // the first row and reusing it.
    assert(mailbox.records.length === 2, `expected two mapped rows, got ${mailbox.records.length}`);
    assert(String(mailbox.records[1].sender).includes("ahmed@example.org"), "the second row lost its sender");
    assertEquals(mailbox.records[1].title, "فاتورة الكهرباء", "the second row lost its subject");
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = original;
  }
});

Deno.test("the count the call carried is the count the vendor was asked for", async () => {
  for (const [asked, askedFor] of [[3, 3], [100, 50]] as const) {
    const vendorStub = vendor();
    const original = globalThis.fetch;
    (globalThis as unknown as { fetch: typeof fetch }).fetch = vendorStub.fetch;
    try {
      const mailbox = surface({ query: "عقد الشقة", limit: asked });
      await runStagedLoop({
        request: "آخر إيميل جالي إيه؟ من مين؟",
        skills: mailbox.skills,
        model: reader(),
        skillContext: ctx,
      });
      assertEquals(vendorStub.executed.length, 1, "the vendor was not asked exactly once");
      const text = String(vendorStub.executed[0].text ?? "");
      assert(
        text.includes(`no more than ${askedFor} records`),
        `asked for ${asked}, the vendor was told: ${text}`,
      );
    } finally {
      (globalThis as unknown as { fetch: typeof fetch }).fetch = original;
    }
  }
});

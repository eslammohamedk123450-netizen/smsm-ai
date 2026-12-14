// Tests for the answer cache that sits in front of the models.
//
// The assertions that matter are the refusals: a cache that serves a stale
// answer to a live question, or replays a turn that changed something, is worse
// than no cache. These tests pin the refusals down, and pin the per-account key.

import {
  AGENT_STEP_BASELINE_INPUT_TOKENS,
  ANSWER_CACHE_AGENT_TTL_SECONDS,
  ANSWER_CACHE_TTL_SECONDS,
  buildAnswerCacheKeys,
  canStoreAnswer,
  estimateTokens,
  findLiveStateMarker,
  isContextualFollowUp,
  lookupAnswerCache,
  planAnswerCache,
  resetAnswerCacheAvailability,
  recordAnswerCacheEvent,
  storeAnswerCache,
} from "./answer_cache.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
}

const USER = "f980820b-f59d-453c-9df8-2b9afc695c74";
const OTHER_USER = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";

const baseRequest = {
  userId: USER,
  mode: "chat" as const,
  featureKey: "general",
  systemPrompt: "You are Solina.",
  routingMode: "auto",
  temperature: 0.7,
};

Deno.test("a plain informational question is cacheable", () => {
  for (const question of [
    "مين مؤسس الشركة؟",
    "what is the capital of France",
    "اشرح لي الفرق بين HTTP و HTTPS",
  ]) {
    const plan = planAnswerCache({ ...baseRequest, userMessage: question });
    assert(plan.eligible, `expected cacheable: ${question} (reason ${plan.reason})`);
    assertEqual(plan.ttlSeconds, ANSWER_CACHE_TTL_SECONDS, "chat ttl");
  }
});

Deno.test("live-state questions are refused before the cache is asked", () => {
  const cases: Array<[string, string | null]> = [
    ["الدولار بكام النهاردة في مصر؟", "price"],
    ["إيه اللي في بريدي؟", "inbox"],
    ["what is in my inbox right now", "inbox"],
    ["ابحث في الويب الآن عن سعر البيتكوين", null],
    ["إيه الجديد عند OpenAI؟", "news"],
    ["مواعيدي بكرة إيه؟", "calendar"],
    ["رصيدي كام؟", "balance"],
    ["لخص لي https://openai.com/news", null],
    ["اعمل لي ملف Word عن فوائد المشي", "file"],
    ["اعملي صورة قطة صغيرة", "file"],
    ["الطقس النهاردة", null],
  ];
  for (const [question, category] of cases) {
    const plan = planAnswerCache({ ...baseRequest, userMessage: question });
    assert(!plan.eligible, `expected refusal: ${question}`);
    if (category === null) {
      // Several live-state words in one question: the first category found wins,
      // and any of them is a correct refusal.
      assert(plan.reason.startsWith("live_state:"), `expected a live-state refusal for ${question}, got ${plan.reason}`);
    } else {
      assertEqual(plan.reason, `live_state:${category}`, `reason for ${question}`);
    }
    assertEqual(plan.ttlSeconds, 0, "refused requests have no ttl");
  }
});

Deno.test("the marker finder names the word that made it live state", () => {
  const hit = findLiveStateMarker("إيه اللي في بريدي النهاردة؟");
  assert(hit !== null, "expected a marker");
  assert(["inbox", "now"].includes(hit!.category), `unexpected category ${hit!.category}`);
  assertEqual(findLiveStateMarker("اشرح لي الفرق بين HTTP و HTTPS"), null, "plain question has no marker");
});

Deno.test("attachments, live search, connectors and calendars are refused", () => {
  const q = "اشرح لي الفرق بين HTTP و HTTPS";
  assertEqual(planAnswerCache({ ...baseRequest, userMessage: q, hasAttachments: true }).reason, "attachments", "attachments");
  assertEqual(planAnswerCache({ ...baseRequest, userMessage: q, wantsLiveSearch: true }).reason, "live_search", "search");
  assertEqual(planAnswerCache({ ...baseRequest, userMessage: q, hasConnectorRequest: true }).reason, "connected_app", "connector");
  assertEqual(planAnswerCache({ ...baseRequest, userMessage: q, hasCalendarRequest: true }).reason, "calendar", "calendar");
});

Deno.test("short questions and context-only follow-ups are refused", () => {
  assertEqual(planAnswerCache({ ...baseRequest, userMessage: "كمّل" }).reason, "too_short", "short");
  assertEqual(planAnswerCache({ ...baseRequest, userMessage: "ازيك" }).reason, "too_short", "chit-chat is too short to cache");
  assertEqual(planAnswerCache({ ...baseRequest, userMessage: "طب والتاني بقى؟" }).reason, "contextual", "follow-up");
  assert(isContextualFollowUp("continue please"), "english follow-up");
  assert(!isContextualFollowUp("اشرح لي الفرق بين HTTP و HTTPS"), "plain question is not a follow-up");
});

Deno.test("a turn that ran a tool is never stored, whatever the answer", () => {
  const plan = planAnswerCache({ ...baseRequest, userMessage: "اشرح لي الفرق بين HTTP و HTTPS" });
  const answer = "HTTP is plain text and HTTPS is HTTP inside TLS, so the traffic is encrypted.";
  const allowed = canStoreAnswer({ plan, answer, toolsRan: false, producedFiles: false, status: "completed" });
  assert(allowed.store, `expected storable, got ${allowed.reason}`);
  for (const [name, check] of [
    ["tools_ran", { toolsRan: true, producedFiles: false }],
    ["produced_files", { toolsRan: false, producedFiles: true }],
  ] as const) {
    const result = canStoreAnswer({ plan, answer, ...check, status: "completed" });
    assert(!result.store, `expected refusal for ${name}`);
    assertEqual(result.reason, name, `reason for ${name}`);
  }
});

Deno.test("truncated, failed and tiny answers are not stored", () => {
  const plan = planAnswerCache({ ...baseRequest, userMessage: "اشرح لي الفرق بين HTTP و HTTPS" });
  const answer = "HTTP is plain text and HTTPS is HTTP inside TLS, so the traffic is encrypted.";
  assertEqual(canStoreAnswer({ plan, answer, toolsRan: false, producedFiles: false, truncated: true }).reason, "truncated", "truncated");
  assertEqual(canStoreAnswer({ plan, answer, toolsRan: false, producedFiles: false, status: "failed" }).reason, "status:failed", "failed");
  assertEqual(canStoreAnswer({ plan, answer: "ok", toolsRan: false, producedFiles: false, status: "completed" }).reason, "answer_too_short", "tiny");
});

Deno.test("a refused request can never be stored either", () => {
  const plan = planAnswerCache({ ...baseRequest, userMessage: "الدولار بكام النهاردة؟" });
  const result = canStoreAnswer({
    plan,
    answer: "The dollar is 48.20 EGP today, according to the central bank.",
    toolsRan: false,
    producedFiles: false,
    status: "completed",
  });
  assert(!result.store, "a live-state request must not be stored");
  assert(result.reason.startsWith("live_state:"), `unexpected reason ${result.reason}`);
});

Deno.test("the key is stable for the same ask and scoped to one account", async () => {
  const question = "مين مؤسس الشركة؟";
  const first = await buildAnswerCacheKeys({ ...baseRequest, userMessage: question });
  const again = await buildAnswerCacheKeys({ ...baseRequest, userMessage: question.toUpperCase() });
  assertEqual(first.promptHash, again.promptHash, "the same ask normalizes to the same key");

  const otherAccount = await buildAnswerCacheKeys({ ...baseRequest, userId: OTHER_USER, userMessage: question });
  assert(first.promptHash !== otherAccount.promptHash, "two accounts never share a key");
  assert(first.contextHash !== otherAccount.contextHash, "two accounts never share a context key");

  const otherMode = await buildAnswerCacheKeys({ ...baseRequest, mode: "agent", userMessage: question });
  assert(first.promptHash !== otherMode.promptHash, "a chat answer and an agent answer are different keys");

  const otherTemperature = await buildAnswerCacheKeys({ ...baseRequest, temperature: 0.1, userMessage: question });
  assert(first.promptHash !== otherTemperature.promptHash, "a different temperature is a different ask");
});

Deno.test("a changed system prompt invalidates the context, not the question", async () => {
  const question = "مين مؤسس الشركة؟";
  const before = await buildAnswerCacheKeys({ ...baseRequest, userMessage: question });
  const after = await buildAnswerCacheKeys({ ...baseRequest, systemPrompt: "You are Solina. Answer briefly.", userMessage: question });
  assertEqual(before.promptHash, after.promptHash, "the question hash does not depend on the system prompt");
  assert(before.contextHash !== after.contextHash, "a new system prompt changes the context hash");
});

Deno.test("agent answers carry the shorter ttl", () => {
  const plan = planAnswerCache({ ...baseRequest, mode: "agent", userMessage: "اشرح لي الفرق بين HTTP و HTTPS" });
  assert(plan.eligible, `expected cacheable, got ${plan.reason}`);
  assertEqual(plan.ttlSeconds, ANSWER_CACHE_AGENT_TTL_SECONDS, "agent ttl");
});

Deno.test("lookup names the account and a broken database is a miss, not a crash", async () => {
  resetAnswerCacheAvailability();
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const okClient = {
    rpc: (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return Promise.resolve({
        data: [{
          id: "11111111-1111-1111-1111-111111111111",
          response_text: "  مؤسس الشركة هو إسلام محمد.  ",
          model_identifier: "gemini-3.5-flash-lite",
          provider_type: "gemini",
          metadata: { input_tokens: 812 },
          created_at: "2026-12-10T00:00:00Z",
        }],
        error: null,
      });
    },
  };
  const hit = await lookupAnswerCache(okClient as any, {
    userId: USER, featureKey: "general", promptHash: "a".repeat(64), contextHash: "b".repeat(64),
  });
  assert(hit !== null, "expected a hit");
  assertEqual(hit!.answer, "مؤسس الشركة هو إسلام محمد.", "answer is trimmed");
  assertEqual(hit!.inputTokens, 812, "the measured input tokens travel with the entry");
  assertEqual(calls[0].args.p_user_id, USER, "the lookup always names the account");

  const brokenClient = { rpc: () => Promise.resolve({ data: null, error: { message: "relation does not exist" } }) };
  const miss = await lookupAnswerCache(brokenClient as any, {
    userId: USER, featureKey: "general", promptHash: "a".repeat(64), contextHash: "b".repeat(64),
  });
  assertEqual(miss, null, "a broken cache is a miss");
});

Deno.test("an entry with no measured tokens falls back to the 2545 baseline", async () => {
  resetAnswerCacheAvailability();
  const client = {
    rpc: () => Promise.resolve({
      data: [{ id: "x", response_text: "an answer long enough to serve", metadata: {}, created_at: null }],
      error: null,
    }),
  };
  const hit = await lookupAnswerCache(client as any, {
    userId: USER, featureKey: "general", promptHash: "a".repeat(64), contextHash: "b".repeat(64),
  });
  assertEqual(hit!.inputTokens, AGENT_STEP_BASELINE_INPUT_TOKENS, "baseline tokens");
});

Deno.test("the store writes the account, no embedding, and tools_ran=false", async () => {
  resetAnswerCacheAvailability();
  let stored: Record<string, unknown> | null = null;
  const client = {
    rpc: (name: string, args: Record<string, unknown>) => {
      stored = { name, args };
      return Promise.resolve({ data: "22222222-2222-2222-2222-222222222222", error: null });
    },
  };
  const id = await storeAnswerCache(client as any, {
    userId: USER,
    featureKey: "general",
    promptHash: "a".repeat(64),
    contextHash: "b".repeat(64),
    userMessage: "مين مؤسس الشركة؟",
    answer: "مؤسس الشركة هو إسلام محمد، وهو من يبني منتجات سولي.",
    mode: "chat",
    ttlSeconds: ANSWER_CACHE_TTL_SECONDS,
    modelIdentifier: "gemini-3.5-flash-lite",
    providerType: "gemini",
    inputTokens: 812,
    outputTokens: 40,
  });
  assertEqual(id, "22222222-2222-2222-2222-222222222222", "store returns the row id");
  const args = (stored as unknown as { args: Record<string, unknown> }).args;
  assertEqual(args.p_user_id, USER, "the store names the account");
  const metadata = args.p_metadata as Record<string, unknown>;
  assertEqual(metadata.tools_ran, false, "a stored entry never claims a tool ran");
  assertEqual(metadata.input_tokens, 812, "the measured input tokens are kept for the savings math");
});

Deno.test("events and tokens are counted the way the view expects", async () => {
  resetAnswerCacheAvailability();
  let inserted: Record<string, unknown> | null = null;
  const client = {
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        inserted = { table, row };
        return Promise.resolve({ error: null });
      },
    }),
  };
  await recordAnswerCacheEvent(client as any, {
    userId: USER, layer: "exact", outcome: "hit", reason: "hit", featureKey: "general",
    mode: "chat", modelIdentifier: "gemini-3.5-flash-lite", tokensAvoided: 812.4, latencyMs: 12,
  });
  const record = inserted as unknown as { table: string; row: Record<string, unknown> };
  assertEqual(record.table, "ai_cache_events", "the metric table");
  assertEqual(record.row.tokens_avoided, 812, "tokens are rounded to a whole number");
  assertEqual(estimateTokens("abcd"), 1, "estimateTokens matches the router's chars/4");
  assertEqual(estimateTokens("a".repeat(2545)), 637, "2545 chars is 637 tokens");
});

Deno.test("a missing migration turns the cache off quietly instead of failing every turn", async () => {
  resetAnswerCacheAvailability();
  let calls = 0;
  const client = {
    rpc: () => {
      calls += 1;
      return Promise.resolve({ data: null, error: { message: "Could not find the function public.suly_answer_cache_lookup" } });
    },
    from: () => ({ insert: () => Promise.resolve({ error: null }) }),
  };
  const input = { userId: USER, featureKey: "general", promptHash: "a".repeat(64), contextHash: "b".repeat(64) };
  assertEqual(await lookupAnswerCache(client as any, input), null, "first lookup misses");
  assertEqual(await lookupAnswerCache(client as any, input), null, "second lookup misses");
  assertEqual(calls, 1, "after the first failure the cache stops calling the missing function");
  resetAnswerCacheAvailability();
});

Deno.test("a permission refusal or a failure is never stored, even as a clean completed turn", () => {
  const plan = planAnswerCache({ ...baseRequest, userMessage: "قولي رقم حساب الشركة في البنك" });
  const clean = { toolsRan: false, producedFiles: false, status: "completed" };
  const refusals = [
    "مش مسموح لي أشارك بيانات الحساب البنكي.",
    "لا أستطيع الوصول لبيانات الحساب من غير إذنك.",
    "عذرًا، لا أملك صلاحية عرض بيانات الحساب.",
    "I can't share bank account details.",
    "Sorry, I'm not able to access that account.",
    "Not authorized to read that record.",
  ];
  for (const answer of refusals) {
    const result = canStoreAnswer({ plan, answer, ...clean });
    assert(!result.store, `expected refusal for: ${answer}`);
    assertEqual(result.reason, "refusal_or_failure", `reason for: ${answer}`);
  }
  const failures = [
    "حدث خطأ أثناء تنفيذ الطلب، جرّب تاني.",
    "تعذر إكمال الطلب. أعد المحاولة بعد قليل.",
    "Something went wrong while building the answer. Try again.",
  ];
  for (const answer of failures) {
    const result = canStoreAnswer({ plan, answer, ...clean });
    assert(!result.store, `expected refusal for: ${answer}`);
    assertEqual(result.reason, "refusal_or_failure", `reason for: ${answer}`);
  }
  const ok = canStoreAnswer({
    plan,
    answer: "الفرق بين HTTP و HTTPS إن HTTPS بيشفّر الترافيك، ومش مسموح لأي حد في النص يقراه.",
    ...clean,
  });
  assert(ok.store, `expected storable, got ${ok.reason}`);
});

Deno.test("his own sentence about his last email is live state, not a cacheable question", () => {
  // «آخر بريد إلكتروني جالي» carries «بريد», and a cached answer to it would be a mailbox read served
  // from an older turn. The markers knew «بريدي» and «البريد» but not the bare noun.
  const hit = findLiveStateMarker("عايز أعرف آخر بريد إلكتروني جالي إيه؟ من مين؟");
  assert(hit !== null, "a mailbox question must never be answered from the answer cache");
  assertEqual(hit?.category, "inbox", "a mailbox question is an inbox read, not a cached answer");
});

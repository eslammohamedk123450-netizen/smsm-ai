// Tests for the routing policy. They pin the decisions that cost money or trust:
// which model serves a role, which capability is refused and why, and where the
// agent stops instead of acting.
import {
  attemptsToolsUnasked,
  canServeRole,
  capabilityForTool,
  describeRoutingConflicts,
  droppedOrderJobs,
  orderLoadDecision,
  gateCapability,
  gateToolSurface,
  isAvailableNow,
  isMeasuredUsable,
  SEARCH_NOT_SET_UP_AR,
  mayServeStage,
  measuredConnectorFlags,
  measurementFor,
  resolveActionBoundary,
  resolveFallbackPlan,
  resolveRoleTier,
  strongestFor,
  type ModelRowFacts,
} from "./routing_policy.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

const rows: ModelRowFacts[] = [
  {
    id: 3,
    identifier: "gemini-3.5-flash-lite",
    enabled: true,
    routingGroup: "free_race",
    priority: 20,
    taskRoles: ["chat", "planner", "worker", "reviewer", "summarizer"],
    capabilities: { chat: true, vision: true, multi_step_agent: true, advanced_reasoning: true },
  },
  {
    id: 4,
    identifier: "gemini-3.8-flash",
    enabled: false,
    routingGroup: "free_race",
    priority: 10,
    taskRoles: ["chat", "worker", "summarizer"],
    capabilities: { chat: true, vision: true, multi_step_agent: true },
  },
  {
    id: 6,
    identifier: "gemini-3.6-flash",
    enabled: true,
    routingGroup: "free_race",
    priority: 30,
    taskRoles: ["chat", "worker"],
    capabilities: { chat: true, read: true, tools: true },
  },
];

Deno.test("a role resolves only to a model the provider actually answered", () => {
  const afterReset = new Date("2026-12-11T12:00:00+02:00");
  assert(resolveRoleTier("chat", rows, afterReset).identifier === "gemini-3.6-flash", "the strongest usable chat row wins");
  assert(resolveRoleTier("planner", rows, afterReset).identifier === "gemini-3.5-flash-lite", "only the light row declares planner");
  assert(resolveRoleTier("reviewer", rows, afterReset).identifier === "gemini-3.5-flash-lite", "only the light row declares reviewer");
});

Deno.test("a spent daily allowance steps a row down without demoting it", () => {
  const spent = new Date("2026-12-10T02:00:00+02:00");
  assert(!isAvailableNow("gemini-3.6-flash", spent), "3.6 is measured usable but its allowance is spent at 02:00");
  assert(isAvailableNow("gemini-3.5-flash-lite", spent), "the light row still answers");
  assert(resolveRoleTier("chat", rows, spent).identifier === "gemini-3.5-flash-lite", "the row that can answer now wins");
  const later = new Date("2026-12-10T10:30:00+02:00");
  assert(resolveRoleTier("chat", rows, later).identifier === "gemini-3.6-flash", "after the reset the stronger row is back on top");
});

Deno.test("a role with no usable model refuses in words instead of borrowing one", () => {
  const blocked: ModelRowFacts[] = [{
    id: 9,
    identifier: "gemini-pro-latest",
    enabled: true,
    routingGroup: "free_race",
    priority: 10,
    taskRoles: ["chat"],
    capabilities: { chat: true },
  }];
  const tier = resolveRoleTier("chat", blocked);
  assert(tier.identifier === null, "a quota-blocked row must not be selected");
  assert(tier.reasonAr.length > 0, "the refusal must carry a sentence for the person");
  assert(tier.reasonAr.includes("quota_blocked"), "the refusal names the measured state");
});

Deno.test("role rules keep the router's general and worker/executor compatibility", () => {
  assert(canServeRole({ ...rows[0], taskRoles: [] }, "reviewer"), "empty roles keep legacy general behaviour");
  assert(canServeRole({ ...rows[0], taskRoles: ["executor"] }, "worker"), "executor is worker-compatible");
  assert(!canServeRole({ ...rows[0], taskRoles: ["planner"] }, "worker"), "planner alone cannot act as worker");
});

Deno.test("tool use is gated on a measured model, not on an advertised one", () => {
  assert(gateCapability("tools", { modelIdentifier: "gemini-3.6-flash" }).allowed, "measured tool calling allows tools");
  const blocked = gateCapability("tools", { modelIdentifier: "gemini-pro-latest" });
  assert(!blocked.allowed, "a quota-blocked model must not be offered tools");
  assert(blocked.code === "model_quota_blocked", "the code names the reason");
  assert(!gateCapability("tools", { modelIdentifier: null }).allowed, "an unknown model is not trusted with tools");
  // 2026-12-10: a missing measurement must not cost the person their tools. Only a row that says
  // the model failed closes the gate; a gap is recorded as model_unmeasured and counted.
  const unmeasured = gateCapability("tools", { modelIdentifier: "suly-nova-1.0" });
  assert(unmeasured.allowed && unmeasured.code === "model_unmeasured", "a gap offers the tools and records the gap");
  assert(!gateCapability("tools", { modelIdentifier: "gemini-2.5-flash" }).allowed, "a row that says the model is absent still closes the gate");
});

Deno.test("image generation needs a provider, a model row and a price row", () => {
  assert(gateCapability("image_generation", {}).code === "no_image_provider", "no provider is the first refusal");
  assert(
    gateCapability("image_generation", { providerServesImages: true, imageModelRows: 0, imagePriceRows: 0 }).code
      === "image_model_not_configured",
    "a provider without a model or price row still refuses",
  );
  assert(
    gateCapability("image_generation", { providerServesImages: true, imageModelRows: 1, imagePriceRows: 1 }).allowed,
    "a fully configured image path is allowed",
  );
});

Deno.test("the media picture skills are gated as the image path, so the refusal is one sentence", () => {
  assert(capabilityForTool("media.image_generate") === "image_generation", "image generation is the image path");
  assert(capabilityForTool("media.image_edit") === "image_generation", "an edit needs the same provider");
  assert(capabilityForTool("media.text_to_speech") === "tools", "speech out only needs a usable model");
  assert(capabilityForTool("media.transcribe") === "tools", "speech in only needs a usable model");
  const { blocked } = gateToolSurface(
    [{ name: "media.image_generate" }, { name: "media.text_to_speech" }],
    { modelIdentifier: "gemini-3.6-flash" },
  );
  const blockedNames = blocked.map((tool) => tool.name);
  assert(blockedNames.includes("media.image_generate"), "no image provider blocks the picture skill");
  assert(!blockedNames.includes("media.text_to_speech"), "speech out is not gated on images");
  const allowed = gateToolSurface(
    [{ name: "media.image_generate" }],
    { modelIdentifier: "gemini-3.6-flash", providerServesImages: true, imageModelRows: 1, imagePriceRows: 1 },
  );
  assert(allowed.blocked.length === 0, "a configured image path offers the picture skill");
});

Deno.test("montage, peer messaging and search refuse with the missing piece named", () => {
  assert(gateCapability("montage", {}).code === "montage_render_not_wired", "montage render is not wired today");
  assert(gateCapability("montage", { montageRenderWired: true }).allowed, "a wired queue allows montage");
  assert(gateCapability("peer_agent", {}).code === "no_peer_transport", "no peer transport today");
  // No key is not a refusal: the chain has a keyless lane, so the capability stays and only the lane
  // it spends changes.
  const keyless = gateCapability("web_search", {});
  assert(keyless.allowed, "a search with no key must still be allowed on the free lane");
  assert(keyless.code === "keyless_search_lane", `expected the keyless code, got ${keyless.code}`);
  assert(gateCapability("web_search", { searchKeyConfigured: true }).allowed, "a configured key allows search");

  // research.deep_search spends the same key. It used to fall through to "tools", so it was offered
  // with no key check and the person was told by the model, after the tool ran, that their account
  // had no search key. The mapping is the assertion: the gate must decide it, not the tool.
  assert(
    capabilityForTool("research.deep_search") === "web_search",
    "deep_search is not gated on the search key, so its failure arrives as a claim about the account",
  );
  assert(
    gateCapability(capabilityForTool("research.deep_search"), { searchKeyConfigured: false }).allowed,
    "deep_search must run on the keyless lane rather than be refused for a missing key",
  );
  assert(
    gateCapability(capabilityForTool("research.deep_search"), { searchKeyConfigured: true }).allowed,
    "deep_search must be allowed when a search key is configured",
  );
});

Deno.test("the search sentence is about this deployment and never about his account", () => {
  // 15 Dec: an account holding eleven search keys was told the search key was not configured. That
  // sentence is what must never come back, whatever the mechanism turns out to be, so the wording is
  // pinned here: it says search is not set up on this server, and it names nothing of his.
  assert(SEARCH_NOT_SET_UP_AR.includes("مش متظبط"), `the sentence must say search is not set up here: ${SEARCH_NOT_SET_UP_AR}`);
  for (const aboutHim of ["حسابك", "عندك", "مفاتيحك", "الخزنة", "خزنتك", "اشتراكك", "مفتاحك"]) {
    assert(
      !SEARCH_NOT_SET_UP_AR.includes(aboutHim),
      `the sentence must not describe his account: "${aboutHim}" in ${SEARCH_NOT_SET_UP_AR}`,
    );
  }
  // And the decision that carries it still carries it, so the wording cannot rot away from the gate.
  assert(
    gateCapability("web_search", {}).insteadAr === SEARCH_NOT_SET_UP_AR,
    "the keyless decision stopped carrying the sentence it exists to word",
  );
});

Deno.test("file writes are allowed only inside the asker's own space", () => {
  assert(gateCapability("file_write", { writesIntoOwnScope: true }).allowed, "own-scope file writes proceed");
  assert(gateCapability("file_write", {}).code === "outside_own_scope", "writing into someone else's space is refused");
});

Deno.test("the gated tool surface never offers a tool the platform cannot run", () => {
  const { blocked } = gateToolSurface(
    [{ name: "web.search" }, { name: "montage.render" }, { name: "writing.social_post" }],
    { modelIdentifier: "gemini-3.6-flash" },
  );
  const names = blocked.map((tool) => tool.name);
  // Search stays on the surface with no key: the keyless lane costs nothing and works, and a gate may
  // refuse on what the system can do, never on what his account holds.
  assert(!names.includes("web.search"), "search must not be blocked for a missing key");
  assert(names.includes("montage.render"), "montage render is blocked without a queue");
  assert(!names.includes("writing.social_post"), "a writing skill runs on a usable model");
});

Deno.test("the execution boundary follows his own order of rules", () => {
  const base = { effect: "read" as const, reachesOtherPeople: false, spendsMoney: false, changesAccount: false, reversible: true, fieldsComplete: true };
  assert(resolveActionBoundary(base).boundary === "proceed", "a read proceeds");
  assert(
    resolveActionBoundary({ ...base, effect: "write", reachesOtherPeople: true }).boundary === "prepare_and_show",
    "a cross-user write is prepared and shown",
  );
  assert(resolveActionBoundary({ ...base, effect: "write", reversible: false }).boundary === "ask", "an irreversible write asks");
  assert(resolveActionBoundary({ ...base, spendsMoney: true }).boundary === "ask", "money asks");
  assert(resolveActionBoundary({ ...base, changesAccount: true }).boundary === "ask", "account changes ask");
  assert(resolveActionBoundary({ ...base, fieldsComplete: false }).boundary === "ask", "a missing field asks instead of guessing");
  assert(
    resolveActionBoundary({ ...base, effect: "write", reachesOtherPeople: true, spendsMoney: true }).boundary === "ask",
    "money outranks prepare-and-show",
  );
});

Deno.test("the fallback chain holds only measured models and refuses honestly when empty", () => {
  const plan = resolveFallbackPlan([
    { identifier: "gemini-3.6-flash", routingGroup: "free_race", declaresRole: true },
    { identifier: "gemini-pro-latest", routingGroup: "paid_fallback", declaresRole: true },
  ]);
  assert(plan.chain.length === 1 && plan.chain[0] === "gemini-3.6-flash", "the quota-blocked row never enters the chain");
  assert(plan.refusalAr === null, "a usable model means no refusal");
  const empty = resolveFallbackPlan([{ identifier: "gemini-pro-latest", routingGroup: "free_race", declaresRole: true }]);
  assert(empty.chain.length === 0, "an empty chain stays empty");
  assert(Boolean(empty.refusalAr), "an empty chain always carries a refusal sentence");
  const noSecondary = resolveFallbackPlan(
    [{ identifier: "gemini-3.6-flash", routingGroup: "paid_fallback", declaresRole: true }],
    { paidFallbackEnabled: false },
  );
  assert(noSecondary.chain.length === 0, "the fallback group is ignored when it is switched off");
});

Deno.test("configuration drift is reported without stopping the router", () => {
  const warnings = describeRoutingConflicts([...rows, {
    id: 7,
    identifier: "gemini-pro-latest",
    enabled: true,
    routingGroup: "free_race",
    priority: 5,
    taskRoles: ["chat"],
    capabilities: { chat: true },
  }]);
  assert(warnings.some((warning) => warning.includes("gemini-pro-latest") && warning.includes("quota_blocked")), "a switched-on but refused row is reported");
  assert(warnings.some((warning) => warning.includes("vision")), "a capability with no measurement behind it is reported");
  assert(isMeasuredUsable("gemini-3.6-flash") && !isMeasuredUsable("gemini-pro-latest"), "measurements are the only source of trust");
  // 2026-12-10: the models that actually served today's turns. Without a row the tools gate
  // refuses every skill tool, which is what three quarters of today's traffic hit.
  assert(isMeasuredUsable("qwen/qwen3.8-27b"), "qwen answered a valid planner decision naming a real tool");
  assert(isMeasuredUsable("agnes-3.0-flash"), "agnes answered four of four planner asks with a real tool");
  assert(gateCapability("tools", { modelIdentifier: "qwen/qwen3.8-27b" }).allowed, "a measured planner keeps the tools");
  assert(gateCapability("tools", { modelIdentifier: "agnes-3.0-flash" }).allowed, "a measured planner keeps the tools");
  assert(!isMeasuredUsable("suly-nova-1.0"), "nova has no measurement yet, so it is still refused");
  assert(measurementFor("gemini-3.8-flash")?.http === 429, "the measured http code is kept beside the model");
  assert(measurementFor("gemini-pro-latest")?.dailyLimit === 0, "a zero daily allowance is recorded as the provider stated it");
});

Deno.test("connector flags follow the measured round trip, in both directions", () => {
  assert(measuredConnectorFlags("gemini-3.5-flash-lite").length === 3, "the light row carried all three connectors");
  assert(measuredConnectorFlags("gemini-3.6-flash").join(",") === "gmail", "only Gmail was measured on the 3.6 row");
  assert(measuredConnectorFlags("gemini-pro-latest").length === 0, "a row the key refuses proves nothing");
});

Deno.test("a connector measured but not declared is reported as refused work", () => {
  const undeclared: ModelRowFacts[] = [{
    id: 6,
    identifier: "gemini-3.6-flash",
    enabled: true,
    routingGroup: "free_race",
    priority: 30,
    taskRoles: ["chat", "worker"],
    capabilities: { chat: true, read: true, tools: true },
  }];
  const warnings = describeRoutingConflicts(undeclared);
  assert(
    warnings.some((warning) => warning.includes("gmail") && warning.includes("does not declare")),
    "a measured connector with no flag is reported",
  );
});

Deno.test("a connector flag with no round trip behind it is reported as a promise", () => {
  const overclaimed: ModelRowFacts[] = [{
    id: 6,
    identifier: "gemini-3.6-flash",
    enabled: true,
    routingGroup: "free_race",
    priority: 30,
    taskRoles: ["chat", "worker"],
    capabilities: { chat: true, read: true, tools: true, gmail: true, google_drive: true },
  }];
  const warnings = describeRoutingConflicts(overclaimed);
  assert(
    warnings.some((warning) => warning.includes("google_drive") && warning.includes("no measurement")),
    "a declared connector with no round trip is reported",
  );
});

Deno.test("the strongest working model is named per job from the measurements", () => {
  const now = new Date("2026-12-10T02:00:00+02:00");
  assert(strongestFor("talk", now) === "gemini-4-hydrogen", "the model that answered every job leads");
  assert(strongestFor("see", now) === "gemini-4-hydrogen", "reading a picture is measured, not assumed");
  assert(strongestFor("code", now) === "gemini-4-hydrogen", "a script that ran and passed is the evidence");
  assert(strongestFor("write", now) === "gemini-4-hydrogen", "constrained writing that met every rule is the evidence");
  const later = new Date("2026-12-11T12:00:00+02:00");
  assert(strongestFor("talk", later) === "gemini-4-hydrogen", "the ranking holds after the daily reset");
});

Deno.test("a model with zero allowance is never offered, however it is labelled", () => {
  assert(measurementFor("gemini-3.1-pro-preview")?.state === "quota_blocked", "pro is a zero-allowance row, not a busy one");
  assert(!isAvailableNow("gemini-3.1-pro-preview", new Date("2030-01-01T00:00:00+02:00")), "waiting never turns it on");
  assert(measurementFor("gemini-2.5-flash")?.state === "absent", "a 404 is dead, not blocked");
  assert(measurementFor("antigravity-preview-latest")?.state === "wrong_endpoint", "a 400 is a different path, not a broken model");
});

Deno.test("a model that calls a tool nobody offered does not get the stage that lists tools", () => {
  assert(attemptsToolsUnasked("openai/gpt-oss-20b"), "20b failed 4 of 4 measured attempts");
  assert(attemptsToolsUnasked("openai/gpt-oss-safeguard-20b"), "safeguard-20b failed its measured attempt");
  assert(attemptsToolsUnasked("openai/gpt-oss-120b"), "120b failed 2 of 4 measured attempts");
  assert(!attemptsToolsUnasked("qwen/qwen3.8-27b"), "qwen returns the call as text");
  assert(!attemptsToolsUnasked("gemini-3.5-flash-lite"), "gemini returns JSON text");
  assert(!attemptsToolsUnasked(null), "an unknown model is not condemned");
  assert(!mayServeStage("openai/gpt-oss-120b", "planner"), "the planner prompt lists tools, so gpt-oss cannot serve it");
  assert(mayServeStage("openai/gpt-oss-120b", "summarizer"), "the summarizer prompt never mentions tools");
  assert(mayServeStage("openai/gpt-oss-120b", "chat"), "plain chat offers no tools at all");
  assert(mayServeStage("qwen/qwen3.8-27b", "planner", { promptTokens: 100 }), "a model that returns text keeps the planner when its own allowance can carry the floor");
});

Deno.test("the ceiling is judged on the real prompt, and the pool build does not pretend to know it", () => {
  // Measured 2026-12-15: a real planner attempt spent 6,388 input tokens against a 7,000 input
  // bucket, and the next attempt inside the same minute was refused at 7,072 / 7,398 / 7,625.
  // The pool build cannot know the prompt, so it refuses only on what the ceiling cannot do with
  // no prompt at all; the attempt loop measures the messages it is about to send.
  assert(mayServeStage("qwen/qwen3.8-27b", "planner"), "a pool build with no prompt must not invent one");
  assert(mayServeStage("qwen/qwen3.8-27b", "planner", { promptTokens: 6_388 }), "6,388 fits the 7,000 input bucket, so one request does start");
  assert(!mayServeStage("qwen/qwen3.8-27b", "planner", { promptTokens: 7_072 }), "7,072 does not fit it, and that is the refusal the rows show");
  assert(mayServeStage("qwen/qwen3.8-27b", "chat"), "plain chat has no floor, so the output bucket never touches it");
  assert(mayServeStage("gemini-3.5-flash-lite", "planner", { promptTokens: 100 }), "a 65536-token maximum carries the floor easily");
  assert(mayServeStage("some/unmeasured-model", "planner"), "an unmeasured model is not refused on a guess");
  assert(!mayServeStage("openai/gpt-oss-120b", "planner", { promptTokens: 100 }), "gpt-oss keeps its tool-call refusal whatever the ceiling");
});

Deno.test("one job's order failing drops that job and keeps the turn", () => {
  // Measured 2026-12-10: the resolver raises EMPTY_JOB for a job with no enabled, resolvable
  // model, and the router used to answer the whole turn with a 500 because it checked every
  // order call together. A job nobody can serve must not decide the fate of the other four.
  const jobs = ["chat", "planner", "worker", "reviewer", "summarizer"];
  const results = [
    { data: [], error: null },
    { data: [], error: null },
    { data: [], error: null },
    { data: [], error: { code: "P0001", message: "EMPTY_JOB: no enabled, resolvable model exists for job reviewer" } },
    { data: [], error: null },
  ];
  const decision = orderLoadDecision(null, jobs, results);
  assert(decision.proceed, "a failed order call must not stop the turn");
  assert(decision.dropped.length === 1, "exactly the failing job is dropped");
  assert(decision.dropped[0].job === "reviewer", "the dropped job is named");
  assert(decision.dropped[0].code === "P0001", "the code travels with it, so the log says why");
});

Deno.test("the catalog failing still stops the turn", () => {
  // Without models or providers there is nothing to route to, so this one still refuses.
  const decision = orderLoadDecision({ message: "permission denied for table ai_models" }, ["chat"], [{ data: [], error: null }]);
  assert(!decision.proceed, "a failed catalog stops the turn");
});

Deno.test("every failing job is named, in the order it was asked for", () => {
  const jobs = ["chat", "planner", "worker"];
  const results = [
    { error: { code: "P0001", message: "EMPTY_JOB: chat" } },
    { error: null },
    { error: { code: "57014", message: "canceling statement due to statement timeout" } },
  ];
  const dropped = droppedOrderJobs(jobs, results);
  assert(dropped.length === 2, "both failures are reported");
  assert(dropped[0].job === "chat" && dropped[1].job === "worker", "the order is the order they were asked in");
});

Deno.test("a clean batch drops nothing and proceeds", () => {
  const decision = orderLoadDecision(null, ["chat", "planner"], [{ data: [], error: null }, { data: [], error: null }]);
  assert(decision.proceed && decision.dropped.length === 0, "nothing is dropped when nothing failed");
});

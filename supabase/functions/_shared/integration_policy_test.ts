// Tests for the integration permission doctrine.
//
// Each test names the outcome it pins and the way an agent could get it wrong. A test here only
// counts once it has been seen to fail against a broken rule (see docs/integration-permissions.md,
// "How these tests were proved").
import {
  buildChatIntegrationPolicy,
  buildPlannerIntegrationPolicy,
  canonicalPayload,
  classifyIntegrationRequest,
  DESTRUCTIVE_TOOL_FAMILIES,
  evaluateIntegrationGate,
  findIntegrationAction,
  INTEGRATION_ACTIONS,
  handbackReply,
  payloadUnchanged,
  type IntegrationKey,
} from "./integration_policy.ts";
import { buildSulyIdentityContext } from "./identity_context.ts";
import { getAgentToolsFromDatabase, getAgentToolRegistry } from "../ai-router/agent/tool_registry.ts";
import { runAgentLoop, type AgentTool } from "../ai-router/agent/orchestrator.ts";
import { tools as legacyToolSchemas } from "../ai-router/agent/tools.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) throw new Error(`${message}: expected ${String(expected)}, received ${String(actual)}`);
}

function outcomeOf(text: string, integration: IntegrationKey): string | null {
  return classifyIntegrationRequest(text, integration)?.outcome ?? null;
}

// ---------------------------------------------------------------- act: his own data, his grant

Deno.test("reading his own data acts alone and never asks", () => {
  const reads: Array<[string, IntegrationKey]> = [
    ["هات آخر ٣ رسائل من سارة", "gmail"],
    ["search my inbox for the invoice from Acme", "gmail"],
    ["اعرض ملفاتي على درايف", "googledrive"],
    ["download the latest report from my drive", "googledrive"],
    ["إيه مواعيدي بكرة؟", "googlecalendar"],
    ["ابحث عن سعر الدولار النهارده", "web"],
  ];
  for (const [text, integration] of reads) {
    const verdict = evaluateIntegrationGate({ text, integration, tool: "connected_app.read", approved: false });
    assertEqual(verdict.outcome, "act", `${text} should be the act tier`);
    assertEqual(verdict.allowed, true, `${text} should run without approval`);
    assertEqual(verdict.needsApproval, false, `${text} must not ask for permission he already gave`);
    assertEqual(verdict.offer, true, `${text} should be offered to the planner`);
    assertEqual(verdict.reply, undefined, `${text} must not produce a refusal`);
  }
});

// ---------------------------------------------------------------- ask: anything that leaves the app

Deno.test("a send asks for that one message and runs only with its own approval", () => {
  const rule = classifyIntegrationRequest("ابعت إيميل لسارة تقولها إن الاجتماع اتأجل", "gmail");
  assert(rule !== null, "an Arabic send request must classify");
  assertEqual(rule.outcome, "ask", "sending leaves the app, so it is the ask tier");
  assertEqual(rule.id, "gmail.send", "the send rule should own this request");

  const unapproved = evaluateIntegrationGate({ text: "ابعت إيميل لسارة", integration: "gmail", tool: "connected_app.write", approved: false });
  assertEqual(unapproved.allowed, false, "an unapproved send must not execute");
  assertEqual(unapproved.needsApproval, true, "an unapproved send must ask");
  assertEqual(unapproved.offer, true, "the write tool must stay available so the preview can be shown");

  const approved = evaluateIntegrationGate({ text: "ابعت إيميل لسارة", integration: "gmail", tool: "connected_app.write", approved: true });
  assertEqual(approved.allowed, true, "a bound approval for this request should let it run");
});

Deno.test("a read request cannot open the write path", () => {
  const verdict = evaluateIntegrationGate({ text: "هات آخر رسالة من سارة", integration: "gmail", tool: "connected_app.write", approved: true });
  assertEqual(verdict.allowed, false, "a read request must never execute a write, even with an approval");
  assertEqual(verdict.reason, "read_requested_write_tool", "the reason should name the mismatch");
  assertEqual(verdict.offer, false, "the write tool must not be offered for a read request");
});

// ---------------------------------------------------------------- hand_back: his to do

Deno.test("a delete never executes, even with an approval in hand", () => {
  const text = "امسح الرسالة دي";
  const rule = classifyIntegrationRequest(text, "gmail");
  assert(rule !== null, "a delete request must classify");
  assertEqual(rule.outcome, "hand_back", "deleting his data is his to do");

  const verdict = evaluateIntegrationGate({ text, integration: "gmail", tool: "connected_app.write", approved: true });
  assertEqual(verdict.allowed, false, "an approval must not unlock a hand-back action");
  assertEqual(verdict.offer, false, "a hand-back action must never be offered to the planner");
  assertEqual(verdict.reason, "hand_back", "the reason should name the tier");
  assert(typeof verdict.reply === "string" && verdict.reply.length > 40, "the user needs the exact steps");
  assert(verdict.reply.includes("سلة المهملات"), "the steps should name the trash, where undo lives");
});

Deno.test("granting access and inviting people are asks with the payload pinned", () => {
  const share = classifyIntegrationRequest("شارك الملف ده مع أحمد", "googledrive");
  assertEqual(share?.outcome, "ask", "a grant to a named person is fully describable and revocable");
  assertEqual(share?.id, "drive.share", "the share rule should own it");
  const shareVerdict = evaluateIntegrationGate({ text: "شارك الملف ده مع أحمد", integration: "googledrive", tool: "connected_app.write", approved: false });
  assertEqual(shareVerdict.needsApproval, true, "a share must ask for that one grant");

  const invite = classifyIntegrationRequest("اعمل اجتماع مع الفريق وادعو سارة", "googlecalendar");
  assertEqual(invite?.outcome, "ask", "an invitation is describable and cancellable");
  assertEqual(invite?.id, "calendar.invite", "the invite rule should own it");
});

Deno.test("revoking access and opening a file to the world are handed back", () => {
  const revoke = classifyIntegrationRequest("الغي المشاركة بتاعة الملف ده", "googledrive");
  assertEqual(revoke?.outcome, "hand_back", "revoking access is his to do");
  assertEqual(revoke?.id, "drive.permissions", "the permission rule should own it");
  assert(handbackReply(revoke!).includes("مشاركة"), "the steps should name the Drive share control");

  const openToAll = classifyIntegrationRequest("خلي الملف متاح لأي حد عنده الرابط", "googledrive");
  assertEqual(openToAll?.outcome, "hand_back", "a public link cannot be un-copied once people have it");
});

Deno.test("an account change is his, not the agent's", () => {
  const rule = classifyIntegrationRequest("غيّر إعدادات الحساب وكلمة السر", "gmail");
  assertEqual(rule?.outcome, "hand_back", "credentials and settings are his to change");
});

// ---------------------------------------------------------------- the restrictive tier wins

Deno.test("a mixed request takes the most restrictive tier", () => {
  const text = "هات آخر رسالة من سارة وامسحها";
  const rule = classifyIntegrationRequest(text, "gmail");
  assert(rule !== null, "a mixed request must classify");
  assertEqual(rule.outcome, "hand_back", "the delete half must dominate the read half");
  assertEqual(rule.id, "gmail.delete", "the delete rule should own the mixed request");
});

// ---------------------------------------------------------------- fail closed

Deno.test("an unclassified write never runs", () => {
  const text = "شغّل الحاجة دي في الجيميل";
  assertEqual(classifyIntegrationRequest(text, "gmail"), null, "this text should match no rule");
  const verdict = evaluateIntegrationGate({ text, integration: "gmail", tool: "connected_app.write", approved: true });
  assertEqual(verdict.allowed, false, "an unclassified write must not execute");
  assertEqual(verdict.offer, false, "an unclassified write must not be offered");
  assertEqual(verdict.reason, "unclassified_write", "the reason should name the fail-closed path");
  assert(typeof verdict.reply === "string" && verdict.reply.length > 20, "the agent should ask one short question instead");
});

// ---------------------------------------------------------------- the agent loop honours the tier

function registryStub(enabled: Record<string, boolean>) {
  return {
    from: () => ({
      select: async () => ({ data: Object.entries(enabled).map(([name, value]) => ({ name, enabled: value })), error: null }),
    }),
  };
}

function availabilityFor(text: string, integration: IntegrationKey, intent: "read" | "write", approved: boolean) {
  const verdict = evaluateIntegrationGate({ text, integration, tool: intent === "write" ? "connected_app.write" : "connected_app.read", approved });
  return {
    verdict,
    availability: {
      "connected_app.status": true,
      "connected_app.read": intent === "read" && verdict.offer !== false,
      "connected_app.read_multiple": false,
      "connected_app.write": intent === "write" && verdict.offer !== false,
      "web.search": false,
    },
  };
}

Deno.test("a hand-back request leaves the write tool unavailable to the planner", async () => {
  const { availability } = availabilityFor("امسح الرسالة دي", "gmail", "write", true);
  const tools = await getAgentToolsFromDatabase(registryStub({ "connected_app.write": true }), availability);
  const write = tools.find((tool) => tool.name === "connected_app.write");
  assert(write !== undefined, "the write tool should still be registered");
  assertEqual(write.available, false, "a hand-back action must not be selectable by the planner");
});

Deno.test("the agent loop stops an unapproved write before it executes", async () => {
  const registered = getAgentToolRegistry().find((tool) => tool.name === "connected_app.write");
  assertEqual(registered?.requiresApproval, true, "the registry must keep the write approval requirement");
  const { availability } = availabilityFor("ابعت إيميل لسارة", "gmail", "write", false);
  const tools = await getAgentToolsFromDatabase(registryStub({ "connected_app.write": true }), availability);
  const write = tools.find((tool) => tool.name === "connected_app.write");
  assert(write?.available === true, "the approved-write path should be offered so the preview can be shown");

  let executions = 0;
  let rejection = "";
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ابعت إيميل لسارة" }],
    tools,
    plan: async () => ({ action: "tool", tool: "connected_app.write", input: { toolkit: "gmail" } }),
    execute: async () => { executions += 1; return { status: "sent" }; },
    onToolRejected: async (_name, _input, reason) => { rejection = reason; },
  });
  assertEqual(result.status, "needs_confirmation", "an unapproved send must pause for confirmation");
  assertEqual(executions, 0, "the connector must not be called before the approval");
  assertEqual(rejection, "approval_required", "the rejection should be explicit");
});

Deno.test("the legacy tool schemas cannot be registered without a tier", () => {
  const registered = new Set(getAgentToolRegistry().map((tool) => tool.name));
  const legacyNames = legacyToolSchemas.map((schema) => schema.function.name);
  assert(legacyNames.includes("gmail_actions"), "the legacy schema should still name a Gmail action");
  for (const name of legacyNames) {
    assert(!registered.has(name), `${name} must not be registered: its send and invite actions have no tier`);
  }
});

Deno.test("the unguarded legacy executor is not wired into any function", async () => {
  // agent/executor.ts can send Gmail and invite calendar guests with raw env tokens, with no
  // approval and no tier. It is unreachable today because nothing imports it or agent/loop.ts.
  // If someone wires it, this test fails first and forces the policy in before the capability.
  const offenders: string[] = [];
  async function walk(dir: string): Promise<void> {
    for await (const entry of Deno.readDir(dir)) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory) {
        if (entry.name === "node_modules") continue;
        await walk(path);
        continue;
      }
      if (!entry.name.endsWith(".ts")) continue;
      if (path.endsWith("agent/executor.ts") || path.endsWith("agent/loop.ts") || path.endsWith("integration_policy_test.ts")) continue;
      const source = await Deno.readTextFile(path);
      if (/from\s+"\.\/executor\.ts"|from\s+"\.\/loop\.ts"|agent\/executor\.ts"|agent\/loop\.ts"/.test(source)) offenders.push(path);
    }
  }
  await walk("supabase/functions");
  assert(
    offenders.length === 0,
    `the unguarded legacy executor is now imported by ${offenders.join(", ")}; route it through integration_policy.ts before wiring it`,
  );
});

// ---------------------------------------------------------------- what the model is told

Deno.test("the planner policy states all three outcomes and every hand-back step", () => {
  const policy = buildPlannerIntegrationPolicy();
  for (const word of ["act", "ask", "hand_back"]) assert(policy.includes(word), `the policy should name the ${word} tier`);
  assert(policy.includes("Do not call a tool"), "the policy must forbid calling a tool for a hand-back action");
  for (const rule of INTEGRATION_ACTIONS.filter((entry) => entry.outcome === "hand_back")) {
    assert(policy.includes(rule.id), `the policy should list ${rule.id}`);
    assert(policy.includes(rule.handback ?? "—"), `the policy should carry the exact steps for ${rule.id}`);
  }
});

Deno.test("the chat policy is in the user's language and names the three cases", () => {
  const policy = buildChatIntegrationPolicy();
  assert(policy.includes("قراءة بياناتك"), "the act tier should be stated plainly");
  assert(policy.includes("الحذف"), "the hand-back tier should be stated plainly");
  assert(policy.includes("بنفسك"), "the user should be told he does the hand-back action himself");
});

Deno.test("the identity prompt carries the rules in agent mode only", () => {
  const agent = buildSulyIdentityContext(false, true).systemPrompt;
  const chat = buildSulyIdentityContext(false, false).systemPrompt;
  assert(agent.includes("صلاحيات التكاملات"), "agent mode should carry the permission rules");
  assert(!chat.includes("صلاحيات التكاملات"), "plain chat mode should not advertise connected-app rules");
});

// ---------------------------------------------------------------- structural completeness

Deno.test("every rule carries what its tier requires", () => {
  const ids = new Set<string>();
  for (const rule of INTEGRATION_ACTIONS) {
    assert(!ids.has(rule.id), `duplicate rule id ${rule.id}`);
    ids.add(rule.id);
    assert(rule.why.length > 20, `${rule.id} needs a reason`);
    assert(rule.patterns.length > 0, `${rule.id} needs at least one trigger`);
    if (rule.outcome === "hand_back") {
      assert(typeof rule.handback === "string" && rule.handback.length > 30, `${rule.id} is handed back, so it needs the exact steps`);
      assert(rule.tool === undefined, `${rule.id} must not declare a tool: a hand-back action never calls one`);
    } else {
      assert(rule.handback === undefined, `${rule.id} is not handed back, so it must not carry hand-back steps`);
    }
    if (rule.ourDefault) assert(typeof rule.openQuestion === "string", `${rule.id} is our default, so the question it answers must be recorded`);
  }
});

Deno.test("the defaults we own are recorded with the question each one answers", () => {
  const draft = findIntegrationAction("gmail.draft");
  assert(draft !== null, "the draft rule should exist");
  assertEqual(draft.ourDefault, true, "a draft is our default, not his ruling");
  assert(draft.openQuestion?.includes("draft") === true, "the question the default answers should be written down");
});

Deno.test("a write executes only from the payload the card showed", () => {
  const approved = canonicalPayload({ to: "sara@example.com", subject: "الاجتماع", body: "اتأجل لبكرة" });
  assertEqual(
    payloadUnchanged(approved, { body: "  اتأجل لبكرة ", subject: "الاجتماع", to: "sara@example.com" }),
    true,
    "field order and stray spaces must not fake a change",
  );
  assertEqual(
    payloadUnchanged(approved, { to: "mona@example.com", subject: "الاجتماع", body: "اتأجل لبكرة" }),
    false,
    "a different recipient is a different payload",
  );
  assertEqual(
    payloadUnchanged(approved, { to: "sara@example.com", subject: "الاجتماع", body: "اتأجل لبكرة. وينفع نجيب معانا منى؟" }),
    false,
    "one added sentence is a change",
  );

  const drifted = evaluateIntegrationGate({
    text: "ابعت إيميل لسارة",
    integration: "gmail",
    tool: "connected_app.write",
    approved: true,
    approvedPayload: approved,
    payload: { to: "mona@example.com", subject: "الاجتماع", body: "اتأجل لبكرة" },
  });
  assertEqual(drifted.allowed, false, "a drifted payload must not send even with an approval in hand");
  assertEqual(drifted.reason, "payload_changed_since_approval", "the reason should name the drift");

  const unchanged = evaluateIntegrationGate({
    text: "ابعت إيميل لسارة",
    integration: "gmail",
    tool: "connected_app.write",
    approved: true,
    approvedPayload: approved,
    payload: { to: "sara@example.com", subject: "الاجتماع", body: "اتأجل لبكرة" },
  });
  assertEqual(unchanged.allowed, true, "the unchanged payload may send");
});

Deno.test("a guest list and an amount are part of the approved payload", () => {
  const approved = canonicalPayload({ title: "مراجعة", guests: ["a@x.com", "b@x.com"], amount: 250 });
  assertEqual(
    payloadUnchanged(approved, { amount: 250, guests: ["b@x.com", "a@x.com"], title: "مراجعة" }),
    true,
    "guest order must not matter",
  );
  assertEqual(
    payloadUnchanged(approved, { title: "مراجعة", guests: ["a@x.com", "b@x.com", "c@x.com"], amount: 250 }),
    false,
    "one more guest is a change",
  );
  assertEqual(
    payloadUnchanged(approved, { title: "مراجعة", guests: ["a@x.com", "b@x.com"], amount: 500 }),
    false,
    "a bigger amount is a change",
  );
});

Deno.test("money and forms ask; a sign-in as him is handed back", () => {
  assertEqual(outcomeOf("اشتري الحاجة دي من الموقع", "web"), "ask", "money always asks");
  const pay = evaluateIntegrationGate({ text: "اشتري الحاجة دي من الموقع", integration: "web", tool: "connected_app.write", approved: false });
  assertEqual(pay.needsApproval, true, "a payment must ask, whatever the amount");

  assertEqual(outcomeOf("املا الاستمارة وابعت نموذج للتقديم", "web"), "ask", "a form sends his details to someone else");
  assertEqual(outcomeOf("سجل دخول بحسابي على الموقع", "web"), "hand_back", "a session as him is his credentials");
});

Deno.test("every destructive tool family is kept out of a generic write approval", () => {
  assert(DESTRUCTIVE_TOOL_FAMILIES.length >= 5, "the families we found must be named");
  for (const family of DESTRUCTIVE_TOOL_FAMILIES) {
    assertEqual(family.tier, "hand_back", `${family.slugs} must not ride on a generic write`);
    assert(family.note.length > 20, `${family.slugs} needs the reason it is dangerous`);
    const owned = INTEGRATION_ACTIONS.some((rule) => rule.integration === family.integration && rule.outcome === "hand_back");
    assert(owned, `${family.integration} needs a hand-back rule that covers ${family.slugs}`);
  }
});

Deno.test("the shipped canonical form matches the parity fixtures byte for byte", async () => {
  // The mobile client and any other implementation must reproduce these strings exactly; the file
  // is the contract both sides build to, so a second canonical form cannot quietly appear.
  const fixtures = JSON.parse(
    await Deno.readTextFile(new URL("./canonical_payload.fixtures.json", import.meta.url)),
  ) as {
    cases: Array<{ name: string; input: Record<string, unknown>; canonical: string }>;
    equivalent: Array<{ a: string; b: string; why: string }>;
    different: Array<{ a: string; b: string; why: string }>;
  };
  const byName = new Map(fixtures.cases.map((entry) => [entry.name, entry]));
  assert(fixtures.cases.length >= 10, "the fixture file should cover the shapes we rely on");
  for (const entry of fixtures.cases) {
    assertEqual(canonicalPayload(entry.input), entry.canonical, `canonical form drifted for "${entry.name}"`);
  }
  for (const pair of fixtures.equivalent) {
    const left = byName.get(pair.a);
    const right = byName.get(pair.b);
    assert(left && right, `missing fixture for ${pair.a} / ${pair.b}`);
    assertEqual(canonicalPayload(left.input), canonicalPayload(right.input), `these must match: ${pair.why}`);
  }
  for (const pair of fixtures.different) {
    const left = byName.get(pair.a);
    const right = byName.get(pair.b);
    assert(left && right, `missing fixture for ${pair.a} / ${pair.b}`);
    assert(
      canonicalPayload(left.input) !== canonicalPayload(right.input),
      `these must differ: ${pair.why}`,
    );
  }
});

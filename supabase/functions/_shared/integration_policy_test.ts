// Tests for the integration permission doctrine.
//
// Each test names the outcome it pins and the way an agent could get it wrong. A test here only
// counts once it has been seen to fail against a broken rule (see docs/integration-permissions.md,
// "How these tests were proved").
import {
  APOLOGY_RULE_AR,
  APOLOGY_RULE_EN,
  buildChatIntegrationPolicy,
  buildChatVaultPolicy,
  buildPlannerIntegrationPolicy,
  buildPlannerVaultPolicy,
  canonicalPayload,
  classifyIntegrationRequest,
  compareApprovedPayload,
  DESTRUCTIVE_TOOL_FAMILIES,
  destructiveConfirmationQuestion,
  evaluateIntegrationGate,
  findIntegrationAction,
  INTEGRATION_ACTIONS,
  handbackReply,
  payloadUnchanged,
  type IntegrationKey,
} from "./integration_policy.ts";
import {
  APPROVED_PAYLOAD_SHAPES,
  argumentRefusalReply,
  buildApprovalPreview,
  buildToolArguments,
  objectBindingFor,
  previewEnvelope,
  objectDisplayFor,
  checkApprovedPayloadShape,
  prepareApprovedPayload,
  shapeActionFor,
} from "./approved_payload_arguments.ts";
import { FAMILY_FIELD_MAPPINGS, fieldMappingForSlug } from "./connector_families/index.ts";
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

// ---------------------------------------------------------------- destructive asks: the second yes

Deno.test("a delete is allowed, and only after a second confirmation names the exact message", () => {
  const text = "امسح الرسالة دي";
  const rule = classifyIntegrationRequest(text, "gmail");
  assert(rule !== null, "a delete request must classify");
  assertEqual(rule.outcome, "ask", "a delete is allowed with explicit confirmation, not handed back");
  assertEqual(rule.id, "gmail.delete", "the delete rule should own it");
  assertEqual(rule.destructive, true, "a delete is destructive and needs the second step");
  assertEqual(rule.handback, undefined, "a destructive ask carries no hand-back steps");

  const objectRef = "الرسالة اللي بعتها لسارة يوم ٥ ديسمبر";
  const unapproved = evaluateIntegrationGate({ text, integration: "gmail", tool: "connected_app.write", approved: false, objectRef });
  assertEqual(unapproved.allowed, false, "nothing runs before the first approval");
  assertEqual(unapproved.needsApproval, true, "the card comes first");
  assertEqual(unapproved.needsDestructiveConfirmation, true, "the second step is announced with the first");

  const firstYesOnly = evaluateIntegrationGate({ text, integration: "gmail", tool: "connected_app.write", approved: true, objectRef });
  assertEqual(firstYesOnly.allowed, false, "one approval must not unlock a delete");
  assertEqual(firstYesOnly.reason, "destructive_confirmation_required", "the reason should name the missing second yes");
  assertEqual(firstYesOnly.needsDestructiveConfirmation, true, "the second step must be asked for");
  assert(firstYesOnly.reply?.includes(objectRef) === true, "the question must name the exact message");
  assert(firstYesOnly.reply?.includes("متأكد إنك عايزني أمسح") === true, "the question must be plain and name the effect");

  const otherObject = evaluateIntegrationGate({
    text, integration: "gmail", tool: "connected_app.write", approved: true, objectRef,
    confirmedObjectRef: "الرسالة اللي بعتها لأحمد",
  });
  assertEqual(otherObject.allowed, false, "a second yes on a different object must not run");
  assertEqual(otherObject.reason, "destructive_confirmation_mismatch", "the reason should name the mismatch");

  const unnamed = evaluateIntegrationGate({ text, integration: "gmail", tool: "connected_app.write", approved: true });
  assertEqual(unnamed.allowed, false, "a card that never named the object cannot be confirmed");
  assertEqual(unnamed.reason, "destructive_object_unnamed", "the reason should say the object was never named");

  const confirmed = evaluateIntegrationGate({
    text, integration: "gmail", tool: "connected_app.write", approved: true, objectRef, confirmedObjectRef: objectRef,
  });
  assertEqual(confirmed.allowed, true, "the approval and the second yes on that exact object allow the delete");
  assertEqual(confirmed.reason, "destructive_confirmed", "the reason should record both steps");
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

Deno.test("revoking access and opening a file to the world are destructive asks", () => {
  const revoke = classifyIntegrationRequest("الغي المشاركة بتاعة الملف ده", "googledrive");
  assertEqual(revoke?.outcome, "ask", "a permission change is allowed with explicit confirmation");
  assertEqual(revoke?.id, "drive.permissions", "the permission rule should own it");
  assertEqual(revoke?.destructive, true, "a revoked grant is not undoable, so it takes the second step");

  const openToAll = classifyIntegrationRequest("خلي الملف متاح لأي حد عنده الرابط", "googledrive");
  assertEqual(openToAll?.id, "drive.permissions", "a public link is the same rule");
  assertEqual(openToAll?.destructive, true, "a public link cannot be un-copied once people have it");

  const gate = evaluateIntegrationGate({
    text: "الغي المشاركة بتاعة الملف ده", integration: "googledrive", tool: "connected_app.write",
    approved: true, objectRef: "الملف «تقرير نوفمبر»",
  });
  assertEqual(gate.allowed, false, "one approval must not change a permission");
  assertEqual(gate.reason, "destructive_confirmation_required", "the second yes is missing");
  assert(gate.reply?.includes("تقرير نوفمبر") === true, "the question must name the exact file");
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
  assertEqual(rule.outcome, "ask", "the delete half dominates the read half");
  assertEqual(rule.id, "gmail.delete", "the delete rule should own the mixed request");
  assertEqual(rule.destructive, true, "and it needs the second confirmation, so the easy half cannot ride along");

  // A destructive ask outranks a plain ask: a send plus a delete is a delete.
  const sendAndDelete = classifyIntegrationRequest("ابعت إيميل لسارة وامسح الرسالة القديمة", "gmail");
  assertEqual(sendAndDelete?.id, "gmail.delete", "the destructive half must win over the plain write");
  assertEqual(sendAndDelete?.destructive, true, "the mixed request takes the second confirmation too");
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
  const { availability } = availabilityFor("غيّر إعدادات الحساب وكلمة السر", "gmail", "write", true);
  const tools = await getAgentToolsFromDatabase(registryStub({ "connected_app.write": true }), availability);
  const write = tools.find((tool) => tool.name === "connected_app.write");
  assert(write !== undefined, "the write tool should still be registered");
  assertEqual(write.available, false, "a hand-back action must not be selectable by the planner");
});

Deno.test("a destructive ask is offered so the card can be shown, and still cannot run on one yes", async () => {
  const { availability } = availabilityFor("امسح الرسالة دي", "gmail", "write", true);
  const tools = await getAgentToolsFromDatabase(registryStub({ "connected_app.write": true }), availability);
  const write = tools.find((tool) => tool.name === "connected_app.write");
  assertEqual(write?.available, true, "the planner needs the tool to produce the card");
  const verdict = evaluateIntegrationGate({
    text: "امسح الرسالة دي", integration: "gmail", tool: "connected_app.write", approved: true,
    objectRef: "الرسالة اللي بعتها لسارة يوم ٥ ديسمبر",
  });
  assertEqual(verdict.allowed, false, "being offered is not permission to run");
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
      // The legacy module is ai-router/agent/executor.ts and agent/loop.ts, which imports it. A
      // sibling "./executor.ts" only means the legacy one inside agent/: skills/gmail/executor.ts
      // is a different module, and it is approval-gated.
      const sibling = path.includes("/ai-router/agent/") && /from\s+"\.\/(executor|loop)\.ts"/.test(source);
      const named = /agent\/executor\.ts"|agent\/loop\.ts"/.test(source);
      if (sibling || named) offenders.push(path);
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
  assert(policy.includes("حذف"), "deleting should be named as an allowed action with confirmation");
  assert(policy.includes("بنفسك"), "the user should be told he does the hand-back action himself");
  assert(policy.includes("سؤال تاني"), "the second, separate confirmation must be stated");
  assert(policy.includes("متأكد إنك عايزني"), "the policy must show the shape of that question");
  assert(policy.includes(APOLOGY_RULE_AR), "the apology and revert line must be carried");
});

Deno.test("the planner policy carries the second confirmation and the apology line", () => {
  const policy = buildPlannerIntegrationPolicy();
  assert(policy.includes("second, separate confirmation"), "the destructive step must be stated for the planner");
  assert(policy.includes("متأكد إنك عايزني"), "the planner must see the shape of the question");
  assert(policy.includes(APOLOGY_RULE_EN), "the apology and revert line must be carried");
  assert(policy.includes("destructive verb hidden inside"), "the hidden-destructive rule must stay");
});

Deno.test("the identity prompt carries the rules in agent mode only", () => {
  const agent = buildSulyIdentityContext(true).systemPrompt;
  const chat = buildSulyIdentityContext(false).systemPrompt;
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

Deno.test("the card's object is compared field by field and a missing field refuses by name", () => {
  // The card shows an object; the router sends an object. Comparing them field by field is what
  // keeps a dropped field from turning into a half-filled request.
  const shown = { to: "sara@example.com", subject: "الاجتماع", body: "اتأجل لبكرة" };
  const same = compareApprovedPayload(shown, { body: "اتأجل لبكرة", subject: "الاجتماع", to: "sara@example.com" });
  assertEqual(same.ok, true, "the same fields in a different order are the same payload");

  const dropped = compareApprovedPayload(shown, { to: "sara@example.com", subject: "الاجتماع" });
  assertEqual(dropped.ok, false, "a dropped field must refuse");
  assertEqual(dropped.reason, "payload_field_missing", "the reason should say a field is missing");
  assertEqual(dropped.missing.join(","), "body", "the refusal should name the field that went missing");

  const swapped = compareApprovedPayload({ guests: ["a@x.com", "b@x.com"] }, { guests: ["a@x.com", "c@x.com"] });
  assertEqual(swapped.ok, false, "a different guest must refuse");
  assertEqual(swapped.changed.join(","), "guests", "the refusal should name the guest list");

  const nothing = compareApprovedPayload(null, shown);
  assertEqual(nothing.ok, false, "no approved payload cannot pass");
  assertEqual(nothing.reason, "no_approved_payload", "an absent card payload is its own reason");

  // A payload that never reached the card is not approved just because it arrived with one.
  const gate = evaluateIntegrationGate({
    text: "ابعت إيميل لسارة",
    integration: "gmail",
    tool: "connected_app.write",
    approved: true,
    approvedPayload: shown,
    payload: { to: "sara@example.com", subject: "الاجتماع" },
  });
  assertEqual(gate.allowed, false, "the gate must refuse a payload missing a field the card showed");
  assert(gate.reply?.includes("body"), "the reply should name the missing field");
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
    assertEqual(family.tier, "ask", `${family.slugs} is allowed only as an ask`);
    assertEqual(family.destructive, true, `${family.slugs} must never ride on a plain write approval`);
    assert(family.note.length > 20, `${family.slugs} needs the reason it is dangerous`);
    const owned = INTEGRATION_ACTIONS.some((rule) => rule.integration === family.integration && rule.destructive === true);
    assert(owned, `${family.integration} needs a destructive rule that covers ${family.slugs}`);
  }
});

Deno.test("every destructive rule can name its exact effect in the question", () => {
  for (const rule of INTEGRATION_ACTIONS.filter((entry) => entry.destructive)) {
    assert(rule.outcome === "ask", `${rule.id} is a destructive ask`);
    assert(typeof rule.effect === "string" && rule.effect.trim().length > 0, `${rule.id} needs its effect for the question`);
    assert(rule.handback === undefined, `${rule.id} is not handed back, so it carries no steps`);
  }
});

Deno.test("the shipped canonical form matches the parity fixtures byte for byte", async () => {
  // The mobile client and any other implementation must reproduce these strings exactly; the file
  // is the contract both sides build to, so a second canonical form cannot quietly appear.
  const fixtures = JSON.parse(
    await Deno.readTextFile(new URL("./canonical_payload.fixtures.json", import.meta.url)),
  ) as {
    canonicalRules: string[];
    shapes: Array<{ action: string; required: string[]; optional: string[]; case: string; rule: string }>;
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

  // The stated rules are part of the contract, not commentary: each one is a property the cases
  // above would break if it stopped being true.
  assertEqual(fixtures.canonicalRules.length, 7, "the canonical rules are pinned one by one");
  for (const rule of fixtures.canonicalRules) assert(rule.trim().length > 0, "an empty rule is not a rule");
});

Deno.test("every toolkit has one pinned payload shape and the fixtures carry it", async () => {
  // There is exactly one payload shape from card to send. A shape that grows a vendor argument
  // name, or loses a required field, is caught here rather than at the card.
  const fixtures = JSON.parse(
    await Deno.readTextFile(new URL("./canonical_payload.fixtures.json", import.meta.url)),
  ) as {
    shapes: Array<{ action: string; required: string[]; optional: string[]; case: string; rule: string }>;
    cases: Array<{ name: string; input: Record<string, unknown> }>;
  };
  const byName = new Map(fixtures.cases.map((entry) => [entry.name, entry]));
  const actions = fixtures.shapes.map((shape) => shape.action).sort();
  assertEqual(
    actions.join(","),
    [
      "calendar.all_day_event",
      "calendar.timed_event",
      "drive.delete",
      "drive.permissions",
      "drive.share",
      "github.commit",
      "github.fork",
      "github.issue",
      "github.merge",
      "gmail.delete",
      "gmail.send",
    ].join(","),
    "every action we pin a shape for is listed once",
  );
  for (const shape of fixtures.shapes) {
    const sample = byName.get(shape.case);
    assert(sample, `shape ${shape.action} points at a missing case: ${shape.case}`);
    const allowed = new Set([...shape.required, ...shape.optional]);
    for (const field of Object.keys(sample.input)) {
      assert(allowed.has(field), `the ${shape.action} payload has a field outside its shape: ${field}`);
    }
    for (const field of shape.required) {
      assert(field in sample.input, `${shape.action} requires ${field} and its case must show it`);
    }
    assert(shape.rule.trim().length > 0, `the ${shape.action} shape needs its rule stated`);
  }

  // The two calendar shapes differ on exactly one thing: a timed event carries end, an all-day
  // event carries all_day and no end.
  const timed = fixtures.shapes.find((shape) => shape.action === "calendar.timed_event");
  const allDay = fixtures.shapes.find((shape) => shape.action === "calendar.all_day_event");
  assert(timed && allDay, "both calendar shapes must be pinned");
  assert(timed!.required.includes("end"), "a timed event requires end");
  assert(!allDay!.required.includes("end"), "an all-day event does not require end");
  assert(allDay!.required.includes("all_day"), "an all-day event requires all_day");
  assert(timed!.required.includes("guests") && !timed!.required.includes("attendees"), "guests are guests");
});

// ---------------------------------------------------------------- the approved payload is the write

Deno.test("the pinned shapes in the module are the shapes the fixtures carry", async () => {
  const fixtures = JSON.parse(
    await Deno.readTextFile(new URL("./canonical_payload.fixtures.json", import.meta.url)),
  ) as { shapes: Array<{ action: string; required: string[]; optional: string[] }> };
  const fromFixtures = fixtures.shapes
    .map((shape) => `${shape.action}:${[...shape.required].sort().join("|")}:${[...shape.optional].sort().join("|")}`)
    .sort()
    .join(",");
  const fromModule = Object.keys(APPROVED_PAYLOAD_SHAPES)
    .map((action) => {
      const shape = APPROVED_PAYLOAD_SHAPES[action];
      return `${action}:${[...shape.required].sort().join("|")}:${[...shape.optional].sort().join("|")}`;
    })
    .sort()
    .join(",");
  assertEqual(fromModule, fromFixtures, "the module and the fixtures must pin the same shapes");
});

Deno.test("a payload outside its shape refuses by name instead of being trimmed", () => {
  const extra = checkApprovedPayloadShape("gmail.send", { to: "a@x.com", subject: "s", body: "b", attendees: ["c@x.com"] });
  assertEqual(extra.ok, false, "a field the shape does not declare must refuse");
  assertEqual(extra.ok === false ? extra.field : null, "attendees", "the refusal must name the field");

  const missing = checkApprovedPayloadShape("calendar.timed_event", { title: "t", start: "s", guests: [] });
  assertEqual(missing.ok, false, "a timed event without end must refuse");
  assertEqual(missing.ok === false ? missing.field : null, "end", "the refusal must name end");

  const allDay = checkApprovedPayloadShape("calendar.all_day_event", { title: "t", start: "2026-12-11", guests: [], all_day: true });
  assertEqual(allDay.ok, true, "an all-day event does not need end");

  const unknown = checkApprovedPayloadShape("gmail.unknown", { to: "a@x.com" });
  assertEqual(unknown.ok, false, "an action with no pinned shape must refuse");
});

Deno.test("the vendor call is built from the approved payload and the tool's own schema", () => {
  const gmailSchema = {
    type: "object",
    properties: { to: {}, subject: {}, body: {}, cc: {} },
    required: ["to", "subject", "body"],
  };
  const built = buildToolArguments({ to: "sara@example.com", subject: "الاجتماع", body: "اتأجل لبكرة" }, gmailSchema);
  assert(built.ok, "a complete payload against a matching schema must build");
  assertEqual(built.ok ? built.args.to : null, "sara@example.com", "the recipient must arrive unchanged");
  assertEqual(built.ok ? built.args.body : null, "اتأجل لبكرة", "the body must arrive unchanged");

  // The schema is the only source of property names. A property the schema does not declare is
  // never filled under a name of our choosing.
  const calendarSchema = {
    type: "object",
    properties: { title: {}, start: {}, end: {}, guests: {} },
    required: ["title", "start", "end", "guests"],
  };
  const event = buildToolArguments(
    { title: "مراجعة", start: "2026-12-10T17:00:00+02:00", end: "2026-12-10T18:00:00+02:00", guests: ["a@x.com"] },
    calendarSchema,
  );
  assert(event.ok, "a payload whose names the schema declares must build");
  assertEqual(JSON.stringify(event.ok ? event.args.guests : null), JSON.stringify(["a@x.com"]), "the guest list arrives as it was approved");

  // A vendor that calls the same thing attendees is not guessed at: the approved field has no
  // declared property, so the call refuses instead of inventing the name.
  const renamed = buildToolArguments(
    { title: "مراجعة", start: "2026-12-10T17:00:00+02:00", end: "2026-12-10T18:00:00+02:00", guests: ["a@x.com"] },
    { type: "object", properties: { title: {}, start: {}, end: {}, attendees: {} }, required: ["title", "start", "end", "attendees"] },
  );
  assertEqual(renamed.ok, false, "an approved field the schema does not declare must refuse");
  assertEqual(renamed.ok === false ? renamed.reason : null, "field_not_in_schema", "the reason must say the name is undeclared");
  assertEqual(renamed.ok === false ? renamed.approvedField : null, "guests", "the refusal must name the approved field");
});

Deno.test("a required argument with no approved value refuses and names the field", () => {
  const schema = { type: "object", properties: { to: {}, subject: {}, body: {} }, required: ["to", "subject", "body"] };
  const built = buildToolArguments({ to: "sara@example.com", subject: "الاجتماع" }, schema);
  assertEqual(built.ok, false, "a missing approved value must refuse, not send a partial request");
  assertEqual(built.ok === false ? built.reason : null, "missing_required_argument", "the reason must say which rule broke");
  assertEqual(built.ok === false ? built.field : null, "body", "the refusal must name the vendor field");

  const refusal = argumentRefusalReply({ reason: "missing_required_argument", field: "body", approvedField: "body" });
  assert(refusal.includes("body"), "the reply must name the field to the user");
});

Deno.test("no approved value is invented, defaulted or coerced on the way to the tool", () => {
  const schema = { type: "object", properties: { amount: {}, currency: {} }, required: ["amount", "currency"] };
  const built = buildToolArguments({ amount: 250, currency: "EGP" }, schema);
  assert(built.ok, "an amount the card showed must build");
  assertEqual(typeof (built.ok ? built.args.amount : null), "number", "the amount must not become a string");

  const noAmount = buildToolArguments({ currency: "EGP" }, schema);
  assertEqual(noAmount.ok, false, "an amount the card never showed cannot be defaulted");
  assertEqual(noAmount.ok === false ? noAmount.field : null, "amount", "the refusal must name the amount");

  const unreadable = buildToolArguments({ to: "a@x.com" }, { type: "object" });
  assertEqual(unreadable.ok, false, "a schema we cannot read refuses instead of guessing names");
  assertEqual(unreadable.ok === false ? unreadable.reason : null, "schema_unavailable", "an unreadable schema has its own reason");

  const unknownField = buildToolArguments({ to: "a@x.com", signature: "x" }, schema);
  assertEqual(unknownField.ok, false, "a field the tool does not declare refuses instead of being dropped");
  assertEqual(unknownField.ok === false ? unknownField.approvedField : null, "signature", "the refusal must name it");
});

Deno.test("the calendar action follows all_day, and other rules keep their own action", () => {
  assertEqual(shapeActionFor("calendar.invite", { all_day: true }), "calendar.all_day_event", "all_day picks the all-day shape");
  assertEqual(shapeActionFor("calendar.invite", { start: "s", end: "e" }), "calendar.timed_event", "a timed event picks the timed shape");
  assertEqual(shapeActionFor("gmail.send", {}), "gmail.send", "the other rules name their own action");
});

// ---------------------------------------------------------------- destructive shapes and the bridge

Deno.test("a destructive action names its exact object, and a card-only field never blocks it", () => {
  // The object is what executes; the words the card adds are for the user, and an empty one is
  // dropped rather than sent.
  const withSubject = prepareApprovedPayload("gmail.delete", { message_id: "18c2f9", subject: "فاتورة نوفمبر" });
  assert(withSubject.ok, "a delete with the message id and its subject is a valid card payload");
  assertEqual(withSubject.ok ? Object.keys(withSubject.payload).sort().join(",") : "", "message_id,subject", "both fields execute when both are named");

  const withoutSubject = prepareApprovedPayload("gmail.delete", { message_id: "18c2f9", subject: "  " });
  assert(withoutSubject.ok, "an empty card-only field must not block the action");
  assertEqual(withoutSubject.ok ? Object.keys(withoutSubject.payload).join(",") : "", "message_id", "the empty subject is dropped, not sent");

  const noObject = prepareApprovedPayload("gmail.delete", { subject: "فاتورة نوفمبر" });
  assertEqual(noObject.ok, false, "a delete without the message id must refuse");
  assertEqual(noObject.ok === false ? noObject.field : null, "message_id", "the refusal must name the object field");

  const fork = prepareApprovedPayload("github.fork", { repo: "org/repo", organization: "" });
  assert(fork.ok, "an empty organization is fine");
  assertEqual(fork.ok ? Object.keys(fork.payload).join(",") : "", "repo", "the empty organization is dropped");
});

Deno.test("a declared value set refuses anything outside it, naming the field", () => {
  const ok = prepareApprovedPayload("drive.permissions", { file_id: "1AbC", email: "a@x.com", role: "remove" });
  assert(ok.ok, "remove is one of the declared roles");

  const bad = prepareApprovedPayload("drive.permissions", { file_id: "1AbC", email: "a@x.com", role: "owner" });
  assertEqual(bad.ok, false, "a role outside the declared set must refuse");
  assertEqual(bad.ok === false ? bad.reason : null, "unknown_field_value", "the reason must say the value is not allowed");
  assertEqual(bad.ok === false ? bad.field : null, "role", "the refusal must name the field");

  const merge = prepareApprovedPayload("github.merge", { repo: "org/repo", pull_number: 12, method: "squash" });
  assert(merge.ok, "squash is a declared merge method");
  const badMerge = prepareApprovedPayload("github.merge", { repo: "org/repo", pull_number: 12, method: "fast-forward" });
  assertEqual(badMerge.ok, false, "an undeclared merge method must refuse");
});

Deno.test("a per-slug declared mapping bridges the card to the vendor, and only for that slug", () => {
  const schema = {
    type: "object",
    properties: { summary: {}, start: {}, end: {}, attendees: {} },
    required: ["summary", "start", "end", "attendees"],
  };
  const card = {
    title: "مراجعة",
    start: "2026-12-10T17:00:00+02:00",
    end: "2026-12-10T18:00:00+02:00",
    guests: ["a@x.com"],
  };
  const bridged = buildToolArguments(card, schema, fieldMappingForSlug("googlecalendar", "GOOGLECALENDAR_CREATE_EVENT"));
  assert(bridged.ok, "the calendar family declares the bridge for this slug");
  assertEqual(bridged.ok ? bridged.args.summary : null, "مراجعة", "title must arrive as the vendor's summary");
  assertEqual(JSON.stringify(bridged.ok ? bridged.args.attendees : null), JSON.stringify(["a@x.com"]), "guests must arrive as the vendor's attendees");

  // The same family, a different slug: no declaration, so nothing is mapped and the call refuses.
  const otherSlug = buildToolArguments(card, schema, fieldMappingForSlug("googlecalendar", "GOOGLECALENDAR_PATCH_EVENT"));
  assertEqual(otherSlug.ok, false, "a mapping declared for one slug must not apply to another");
  assertEqual(otherSlug.ok === false ? otherSlug.reason : null, "field_not_in_schema", "an unmapped shape field refuses");

  // Another family does not inherit the calendar bridge either.
  const otherFamily = buildToolArguments(card, schema, fieldMappingForSlug("googledrive", "GOOGLECALENDAR_CREATE_EVENT"));
  assertEqual(otherFamily.ok, false, "a mapping is scoped to its family as well as its slug");

  // No family at all: nothing is mapped.
  const noFamily = buildToolArguments(card, schema, fieldMappingForSlug("", "GOOGLECALENDAR_CREATE_EVENT"));
  assertEqual(noFamily.ok, false, "an unknown family maps nothing");
});

Deno.test("every declared mapping belongs to a family that declares it, per slug", () => {
  const families = Object.keys(FAMILY_FIELD_MAPPINGS);
  assert(families.length >= 4, "each connected family has its own module");
  for (const [family, bySlug] of Object.entries(FAMILY_FIELD_MAPPINGS)) {
    for (const [slug, mapping] of Object.entries(bySlug)) {
      assertEqual(slug, slug.toUpperCase(), `${family}: a slug is declared in the vendor's upper-case form`);
      for (const [cardField, vendorField] of Object.entries(mapping)) {
        assert(cardField.trim().length > 0 && vendorField.trim().length > 0, `${family}/${slug}: a mapping needs both sides`);
        assert(cardField !== vendorField, `${family}/${slug}: a mapping that maps a name to itself is not a mapping`);
      }
    }
  }
  assertEqual(Object.keys(FAMILY_FIELD_MAPPINGS.googlecalendar?.GOOGLECALENDAR_CREATE_EVENT ?? {}).sort().join(","), "guests,title", "the calendar bridge is exactly the two reviewed fields");
});

// ---------------------------------------------------------------- the object string is the server's

Deno.test("the server builds one binding string and one display form per destructive shape", () => {
  const gmailCard = { message_id: "18c2f9", subject: "فاتورة نوفمبر" };
  assertEqual(objectBindingFor("gmail.delete", gmailCard), "gmail.delete:18c2f9", "the binding names the action and the object id");
  assertEqual(objectDisplayFor("gmail.delete", gmailCard), "الرسالة «فاتورة نوفمبر» (رقم 18c2f9)", "the display is what a person would say");
  assertEqual(objectDisplayFor("gmail.delete", { message_id: "18c2f9" }), "الرسالة رقم 18c2f9", "with no subject the id is the name");
  assertEqual(objectBindingFor("drive.delete", { file_id: "1AbC", name: "تقرير نوفمبر" }), "drive.delete:1AbC", "a file delete binds the file");
  assertEqual(objectDisplayFor("drive.delete", { file_id: "1AbC", name: "تقرير نوفمبر" }), "الملف «تقرير نوفمبر» (رقم 1AbC)", "and shows the file's name");
  assertEqual(objectBindingFor("drive.permissions", { file_id: "1AbC", email: "a@x.com", role: "remove" }), "drive.permissions:1AbC:a@x.com:remove", "a permission change binds file, person and role");
  assertEqual(objectDisplayFor("drive.permissions", { file_id: "1AbC", email: "a@x.com", role: "remove" }), "«a@x.com» على الملف رقم 1AbC", "and shows the person and the file");
  assertEqual(objectBindingFor("github.merge", { repo: "org/repo", pull_number: 12 }), "github.merge:org/repo#12", "a merge binds the pull request");
  assertEqual(objectDisplayFor("github.merge", { repo: "org/repo", pull_number: 12 }), "طلب السحب رقم 12 في org/repo", "and shows it in words");
  assertEqual(objectBindingFor("github.fork", { repo: "org/repo" }), "github.fork:org/repo", "a fork binds the repo");
  assertEqual(objectBindingFor("gmail.send", { to: "a@x.com", subject: "s", body: "b" }), "", "a plain send has no destructive object");
});

Deno.test("the preview carries the binding string and the display form, and only one of them binds", () => {
  const card = { message_id: "18c2f9", subject: "فاتورة نوفمبر" };
  const built = buildApprovalPreview("gmail.delete", card);
  assert(built.ok, "the preview must build from a valid card payload");
  const preview = built.ok ? built.preview : null;
  assert(preview !== null, "a valid payload yields a preview");
  assertEqual(preview!.object, objectBindingFor("gmail.delete", card), "the preview's object is the server's binding string");
  assertEqual(preview!.object_display, objectDisplayFor("gmail.delete", card), "the preview carries the display form too");
  assert(preview!.question.includes(preview!.object_display), "the question says the display form");
  assert(!preview!.question.includes(preview!.object), "the question never says the binding string");

  const text = "امسح الرسالة دي";
  const accepted = evaluateIntegrationGate({
    text, integration: "gmail", tool: "connected_app.write", approved: true,
    objectRef: preview!.object, objectDisplay: preview!.object_display, confirmedObjectRef: preview!.object,
  });
  assertEqual(accepted.allowed, true, "the binding string the preview carries is what the gate accepts back");

  // The display form is a sentence, not a key: echoing it must not satisfy the comparison.
  const displayEchoed = evaluateIntegrationGate({
    text, integration: "gmail", tool: "connected_app.write", approved: true,
    objectRef: preview!.object, objectDisplay: preview!.object_display, confirmedObjectRef: preview!.object_display,
  });
  assertEqual(displayEchoed.allowed, false, "the display form must never leak into the comparison");
  assertEqual(displayEchoed.reason, "destructive_confirmation_mismatch", "the reason must name the mismatch");
  assert(displayEchoed.reply?.includes(preview!.object_display) === true, "and the reply still speaks in the display form");

  // A client-built variant of the same object refuses, which is why the server owns the binding.
  const clientBuilt = evaluateIntegrationGate({
    text, integration: "gmail", tool: "connected_app.write", approved: true,
    objectRef: preview!.object, confirmedObjectRef: "الرسالة فاتورة نوفمبر رقم 18c2f9",
  });
  assertEqual(clientBuilt.allowed, false, "a client-built variant of the same object must not pass");

  // Padding on a card-only field cannot move the binding string.
  const padded = buildApprovalPreview("gmail.delete", { message_id: "18c2f9", subject: "  فاتورة نوفمبر " });
  assert(padded.ok, "a padded subject is still a valid payload");
  assertEqual(padded.ok ? padded.preview.object : null, preview!.object, "the binding does not move with padding");

  // The preview carries the prepared payload, the one that will execute: an empty card-only field is
  // already gone from it, so the card and the call cannot disagree about what is being sent.
  const emptySubject = buildApprovalPreview("gmail.delete", { message_id: "18c2f9", subject: "" });
  assert(emptySubject.ok, "an empty subject is a valid card payload");
  assertEqual(emptySubject.ok ? Object.keys(emptySubject.preview.payload).join(",") : "", "message_id", "the preview carries the prepared payload, not the raw one");
  assertEqual(emptySubject.ok ? emptySubject.preview.object_display : null, "الرسالة رقم 18c2f9", "and the display form follows what will actually be sent");
});

Deno.test("every destructive rule and its pinned shape agree on the effect and the question", () => {
  const samples: Record<string, Record<string, unknown>> = {
    "gmail.delete": { message_id: "18c2f9", subject: "فاتورة نوفمبر" },
    "drive.delete": { file_id: "1AbC", name: "تقرير" },
    "drive.permissions": { file_id: "1AbC", email: "a@x.com", role: "remove" },
    "github.merge": { repo: "org/repo", pull_number: 12 },
    "github.fork": { repo: "org/repo" },
  };
  for (const rule of INTEGRATION_ACTIONS.filter((entry) => entry.destructive)) {
    const action = shapeActionFor(rule.id, {});
    if (!APPROVED_PAYLOAD_SHAPES[action]) {
      // A destructive rule with no pinned shape cannot produce a card payload at all, so it fails
      // closed instead of inventing an object to confirm.
      const refused = buildApprovalPreview(action, {});
      assertEqual(refused.ok, false, `${rule.id} has no pinned shape, so it must not build a preview`);
      assertEqual(refused.ok === false ? refused.reason : null, "unknown_action", `${rule.id} refuses as an unknown action`);
      continue;
    }
    const sample = samples[action];
    assert(sample, `${rule.id} needs a sample payload here`);
    const built = buildApprovalPreview(action, sample);
    assert(built.ok, `${action} must build a preview`);
    assertEqual(built.ok ? built.preview.effect : null, rule.effect, `${action}: the shape's effect must be the rule's effect`);
    assert((built.ok ? built.preview.object : "").length > 0, `${action} must produce a non-empty binding string`);
    assert((built.ok ? built.preview.object_display : "").length > 0, `${action} must produce a display form`);
    assertEqual(
      built.ok ? built.preview.question : "",
      destructiveConfirmationQuestion(rule, built.ok ? built.preview.object_display : ""),
      `${action}: the preview's question must be the gate's question`,
    );
  }
});

Deno.test("the envelope carries the request id beside everything else the client needs", () => {
  // A binding read from two places will one day be read from the wrong one, so the id rides with the
  // preview it belongs to.
  const built = buildApprovalPreview("gmail.delete", { message_id: "18c2f9", subject: "فاتورة نوفمبر" });
  assert(built.ok, "the preview must build");
  const envelope = previewEnvelope(built.ok ? built.preview : {
    payload: {}, object: "", object_display: "", effect: "", question: "",
  }, "3f1c2a9e-7b4d-4a51-9c0e-2d8b6f5a1c33");
  assertEqual(envelope.request_id, "3f1c2a9e-7b4d-4a51-9c0e-2d8b6f5a1c33", "the request id arrives with the preview");
  assertEqual(envelope.object, built.ok ? built.preview.object : null, "the binding string is untouched");
  assertEqual(envelope.object_display, built.ok ? built.preview.object_display : null, "the display form is untouched");
  assertEqual(envelope.question, built.ok ? built.preview.question : null, "the question is untouched");
  assertEqual(
    Object.keys(envelope).sort().join(","),
    "effect,object,object_display,payload,question,request_id",
    "the envelope is the preview plus the id, nothing else",
  );
});

Deno.test("the planner policy carries the vault rules: links, not values in a chat", () => {
  const policy = buildPlannerIntegrationPolicy();
  assert(policy.includes("Never ask a person to type a secret in a chat"), "the rule must be stated, not implied");
  assert(policy.includes("vault.request_secret"), "the link tool must be named, or the model has no path to it");
  assert(policy.includes("at the moment it is used"), "the fetch-on-use rule must be there");
  assert(policy.includes("vault.request_permission"), "the permission step must be named");
  assert(policy.includes("only for the action it was approved for"), "the scope rule must be there");
  for (const reason of ["missing", "expired", "out of uses", "not allowed for that action"]) {
    assert(policy.includes(reason), `a refusal must be named for what it is: ${reason}`);
  }
  assert(policy.includes("Never silently retry"), "a silent retry with another secret is the failure this prevents");
  assert(policy.includes(buildPlannerVaultPolicy()), "the vault section is carried whole, not summarised");
  assert(policy.includes("A link exists only if you called vault.request_secret"), "a described link with no URL is the failure this prevents");
});

Deno.test("the chat vault rules are in the user's language and say the same four things", () => {
  const policy = buildChatVaultPolicy();
  assert(policy.includes("الأسرار والخزنة"), "the section has to be findable");
  assert(policy.includes("vault.request_secret"), "the link tool is named in the Arabic rules too");
  assert(policy.includes("ما تطلبش من حد يكتب سر في المحادثة"), "no typing a secret in chat");
  assert(policy.includes("وقت استخدامه"), "fetch at the moment of use");
  assert(policy.includes("ما توسّعش الإذن"), "do not stretch a permission");
  assert(policy.includes("خلصت استخداماته"), "an out-of-uses refusal is named");
  assert(buildChatIntegrationPolicy().includes(policy), "the chat prompt carries it with the rest of the rules");
});

Deno.test("agent mode carries the vault rules, and plain chat mode does not", () => {
  const agent = buildSulyIdentityContext(true).systemPrompt;
  const chat = buildSulyIdentityContext(false).systemPrompt;
  assert(agent.includes("الأسرار والخزنة"), "agent mode is where a secret is actually needed");
  assert(!chat.includes("الأسرار والخزنة"), "plain chat mode should not carry vault tool rules");
});

// supabase/functions/ai-router/agent/planner_prompt_test.ts
//
// The two prompt facts that made a live write fail twice, held in place.
//
// Measured on 14 Dec, live: the planner called contributions.add twice with an empty input while the
// link was in the message it was reading. The prompt's only worked example of a tool decision showed
// `"input":{}`, and the correction the loop wrote after the first refusal was a system message, which
// the planner is handed a conversation with every system message dropped from. So the retry carried no
// information and the model repeated itself exactly.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildPlannerSystemPrompt,
  describeTools,
  foldPlannerNotes,
  matchedTools,
  PLANNER_RULES,
  plannerConversation,
  requiredFieldNote,
  TOOL_DECISION_EXAMPLE,
} from "./planner_prompt.ts";
import { MAIL_SKILLS } from "../skills/families/mail.ts";
import { GMAIL_SKILL_SPECS } from "../skills/gmail/family.ts";
import { DECISION_RULES } from "./planner_rules.ts";
import type { AgentTool } from "./orchestrator.ts";

const WRITE: AgentTool = {
  name: "contributions.add",
  description: "ابعت لينك GitHub فيه مهارة كتبها المستخدم.",
  effect: "write",
  requiresApproval: true,
  inputSchema: {
    type: "object",
    properties: { link: { type: "string", description: "اللينك زي ما المستخدم بعته بالظبط" } },
    required: ["link"],
    additionalProperties: false,
  },
};

Deno.test("the worked example of a tool decision carries a field, never an empty input", () => {
  assert(!TOOL_DECISION_EXAMPLE.includes('"input":{}'), `the example is empty again: ${TOOL_DECISION_EXAMPLE}`);
  const json = TOOL_DECISION_EXAMPLE.trim();
  const parsed = JSON.parse(json) as { action: string; tool: string; input: Record<string, unknown> };
  assertEquals(parsed.action, "tool");
  assert(Object.keys(parsed.input).length > 0, "the example's input has no field");
  // And it is the example the rules actually show, not a constant nobody reads.
  assert(PLANNER_RULES.some((rule) => rule.includes(json)), "the rules do not show the example");
});

Deno.test("the rules say required fields are filled from the person's own message", () => {
  const joined = PLANNER_RULES.join(" ");
  assert(/required/i.test(joined), "no rule mentions required fields");
  assert(/copied exactly|copy the value/i.test(joined), "no rule says to copy the value from the message");
  assert(/never send an empty input/i.test(joined), "no rule forbids an empty input");
});

Deno.test("the planner is given the argument schema of a tool the request could need", () => {
  const request = "ساهم بيه https://github.com/example/repo";
  const schemaTools = matchedTools(request, [WRITE]);
  assert(schemaTools.some((tool) => tool.name === WRITE.name), "the tool the request names is not in the schema shortlist");
  const prompt = buildPlannerSystemPrompt([WRITE], { schemaTools });
  assert(prompt.includes('"link"'), "the prompt does not name the field");
  assert(prompt.includes('"required":["link"]'), "the prompt does not say the field is required");
  assert(prompt.includes("اللينك زي ما المستخدم بعته"), "the prompt dropped the field's own description");
});

Deno.test("every tool is named in the listing even when only some schemas are shown", () => {
  const other: AgentTool = { name: "calendar.list_events", description: "اقرا المواعيد", effect: "read" };
  const prompt = buildPlannerSystemPrompt([WRITE, other], { schemaTools: [WRITE] });
  assert(prompt.includes("contributions.add - "), "the listed tool is missing");
  assert(prompt.includes("calendar.list_events - "), "a tool without a schema must still be named");
  assert(!prompt.includes("calendar.list_events: {"), "a schema was shown for a tool that was not shortlisted");
  assertEquals(describeTools([WRITE]).split("\n").length, 1);
});

Deno.test("a tool outside the schema shortlist still names its required fields", () => {
  // The shortlist is chosen by word overlap with the person's sentence. A tool the words missed used
  // to be listed by name and purpose only, so the planner could not know it takes a field and called
  // it with {} - the empty call this whole line exists to stop. The names travel with every tool now.
  const other: AgentTool = { name: "calendar.list_events", description: "اقرا المواعيد", effect: "read" };
  const prompt = buildPlannerSystemPrompt([WRITE, other], { schemaTools: [other] });
  assert(prompt.includes("contributions.add - "), "the tool is missing from the listing");
  assert(prompt.includes("[required: link]"), "a tool outside the shortlist does not name its required field");
  // A tool that declares nothing gets nothing appended: the line says only what is true of it.
  const calendarLine = prompt.split("\n").find((line) => line.startsWith("calendar.list_events - ")) ?? "";
  assert(!calendarLine.includes("[required:"), `a tool with no required field got a note: ${calendarLine}`);
  // And the note is names only. The schema, with its types and its own descriptions, stays in the
  // argument block: this line is the cheap half, and it must stay cheap.
  assertEquals(requiredFieldNote(WRITE), " [required: link]");
  assert(requiredFieldNote(WRITE).length < 80, "the note grew into a schema");
  assertEquals(requiredFieldNote(other), "");
});

Deno.test("a correction written for the planner travels where the planner reads", () => {
  const note = "Agent tool contributions.add was not carded and not run: these required fields are empty: link.";
  const folded = foldPlannerNotes("A tool has already run.", [note]);
  assert(folded.includes(note), "the correction is not in the note the planner reads");
  assert(folded.startsWith("A tool has already run."), "the step note itself must stay first");
  // And the planner conversation still drops system messages, which is why the fold exists.
  const dropped = plannerConversation([
    { role: "system", content: note },
    { role: "user", content: folded },
  ]);
  assertEquals(dropped.length, 1);
  assertEquals(dropped[0].role, "user");
  assertEquals(foldPlannerNotes("note", []), "note");
  assertEquals(foldPlannerNotes("note", ["", "  "]), "note");
});

Deno.test("attached Egyptian pronouns put the compose schema ahead of ten Gmail ties", () => {
  const ids = ["gmail.label_message", "gmail.mark_read", "gmail.mark_unread", "gmail.unread",
    "gmail.with_attachments", "gmail.read_message", "gmail.forward_and_delegate", "mail.watch",
    "gmail.search", "gmail.read_thread", "gmail.create_draft"];
  const liveOrder = ids.map((name) => {
    const description = [...GMAIL_SKILL_SPECS, ...MAIL_SKILLS].find((skill) => skill.id === name)?.description;
    assert(description, `missing fixture for ${name}`);
    return { name, description };
  });
  for (const verb of ["ابعتلهم", "ابعتلها", "ابعتهولي", "ابعتوا", "ابعتي", "ابعتهم"]) {
    for (const noun of ["ايميل", "إيميل"]) {
      const message = `${verb} ${noun}`;
      const matched = matchedTools(message, liveOrder, 10);
      assertEquals(matched[0]?.name, "gmail.create_draft", message);
      assertEquals(matched.length, 10);
    }
  }
});

Deno.test("a clitic base can only reorder ties within one explicitly named family", () => {
  const draft = { name: "gmail.create_draft", description: "ابعت إيميل" };
  const read = { name: "gmail.read_message", description: "اقرا إيميل" };
  const substring = { name: "gmail.substring", description: "متابعتش إيميل" };
  const noLiteral = { name: "gmail.verb_only", description: "ابعت" };
  const other = { name: "company.order", description: "ابعت إيميل" };
  const tools = [other, substring, read, draft, noLiteral];
  assertEquals(matchedTools("ابعتلهم إيميل", tools), [other, draft, substring, read]);
  assertEquals(matchedTools("ابعتلهم", tools), []);
  assertEquals(matchedTools("ابعتلهم إيميل وتقويم", tools), [other, substring, read, draft]);
  assertEquals(matchedTools("ابعتلهم موعد في التقويم", tools), []);
  assertEquals(matchedTools("lookup", [{ name: "tool.lookup", description: "lookup" }]),
    [{ name: "tool.lookup", description: "lookup" }]);
});

Deno.test("an explicit calendar noun can break a tie within calendar without promoting mail", () => {
  const show = { name: "calendar.list_events", description: "اعرض موعد في التقويم" };
  const create = { name: "calendar.create_event", description: "اكتب موعد في التقويم" };
  const draft = { name: "gmail.create_draft", description: "اكتب موعد في التقويم" };
  assertEquals(matchedTools("اكتبلها موعد في التقويم", [show, draft, create]), [create, draft, show]);
});

Deno.test("alef equivalence is only an eligibility fallback for an explicit family noun", () => {
  const plain = { name: "gmail.plain", description: "ايميل" };
  const hamza = { name: "gmail.hamza", description: "إيميل" };
  const unrelated = { name: "writing.translate", description: "إيميل أحدث طبيعة" };
  const literal = { name: "gmail.literal", description: "طبيعة" };
  assertEquals(matchedTools("ايميل", [unrelated, hamza]), [hamza]);
  assertEquals(matchedTools("إيميل", [plain]), [plain]);
  assertEquals(matchedTools("ايميل", [unrelated, plain, hamza]), [plain]);
  assertEquals(matchedTools("إيميل", [unrelated, plain, hamza]), [unrelated, hamza]);
  assertEquals(matchedTools("ايميل طبيعة", [literal, hamza]), [literal]);
  assertEquals(matchedTools("ايميل وتقويم", [unrelated, hamza]), []);
  assertEquals(matchedTools("احدث", [unrelated, hamza]), []);
});

Deno.test("the decision rules have one home, and the planner's prompt reads it", async () => {
  // A rule in two places is a rule updated in one. The landlord rule was in the identity prompt, which
  // this planner never reads; the first fix copied it into PLANNER_RULES, which is the same mistake in
  // a smaller shape. The rules now live in planner_rules.ts and both the list and the prompt read it.
  const prompt = buildPlannerSystemPrompt([{ name: "gmail.create_draft", description: "Leave a draft", effect: "write" }]);
  for (const rule of DECISION_RULES) {
    assert(prompt.includes(rule), `a decision rule is not in the prompt: ${rule.slice(0, 60)}…`);
    assert(PLANNER_RULES.includes(rule), `a decision rule is not in PLANNER_RULES: ${rule.slice(0, 60)}…`);
  }
  // No copy: the module is imported, and the rule text is not written out in the prompt builder.
  const source = await Deno.readTextFile(new URL("./planner_prompt.ts", import.meta.url));
  assert(source.includes('from "./planner_rules.ts"'), "the prompt builder does not import the rules module");
  assert(source.includes("clarify is for a missing recipient") === false, "the rule text is written out in the builder as well as the module");
});

Deno.test("the decision rules fit the budget the small prompt was built for", () => {
  // planner_prompt.ts:1-12: the identity prompt is 3,019 tokens, the fast models allow 8,000 per
  // minute, and with the identity prompt in the request they answer 413. The rules that had to leave
  // that prompt have to stay small, or they cost the thing the small prompt was built to protect.
  const chars = DECISION_RULES.join(" ").length;
  const tokens = Math.ceil(chars / 4);
  // 450, not the 300 this started at, and the reason is measured rather than convenient: the 300 was
  // set when the planner's prompt carried 203 tools and 26,357 characters, about 6.6k tokens against a
  // 7,000-token input ceiling, so every line of rules competed with the catalog. The catalog is the
  // door now and step 0 is 6,115 characters - about 1.5k tokens - and the rules are what is left that
  // decides a step. The assertion stays, because a prompt that grows back past the ceiling is the
  // failure it was written for.
  assert(tokens < 450, `the decision rules are about ${tokens} tokens, over the 450 budget`);
});

Deno.test("a compose request is writing, and it needs no account", () => {
  // Benchmark T7, 21 Dec: the user asked for a reply to an email with no mailbox connected, the
  // planner called gmail.search, the tool answered with the connect sentence, and the answer gate
  // served that sentence instead of the draft. The rule has to reach the planner that chooses the tool.
  const prompt = buildPlannerSystemPrompt([{ name: "gmail.search", description: "Search the signed-in user's own Gmail", effect: "read" }]);
  assert(prompt.includes("is writing, not reading"), "the compose rule is not in the planner prompt");
  assert(prompt.includes("do not search his mailbox for what he already gave you"), "the rule does not forbid the search it replaced");
  assert(prompt.includes("a draft he can send beats a link to connect"), "the rule does not say a draft outranks a connect link");
});

Deno.test("a missing recipient is a message written out, not a form", () => {
  // 17 Dec on v564: the landlord and the broken boiler, «send them an email», and the planner answered
  // «who should I send it to, and what should it say?» with create_draft on its surface. A missing
  // recipient is not a clarify: the message is written out, the address is the one question.
  const prompt = buildPlannerSystemPrompt([{ name: "gmail.create_draft", description: "Leave a draft", effect: "write" }]);
  assert(prompt.includes("clarify is only for confirming a destructive action"), "the clarify rule is not in the planner prompt");
  assert(prompt.includes("A missing recipient is not a clarify"), "the rule does not say a missing recipient is not a clarify");
  assert(/write the whole message in your reply/u.test(prompt), "the rule does not say to write the message out");
  assert(/call no write tool/u.test(prompt), "the rule does not say to call no write tool for it");
  assertEquals(PLANNER_RULES.some((rule) => rule.startsWith("clarify is only for confirming a destructive action")), true);
});
Deno.test("the list carries no ranking, and says so", () => {
  // 18 Dec, the twenty: the right tool was first in 0 of 20 and in the top three in 1 of 20. The
  // ranking cost 1,245 characters and pointed at the wrong tools, so it is out of the list. What
  // changed the behaviour on v572 was the sentence, and the sentence is always here now.
  const tools = [
    { name: "gmail.create_draft", description: "Leave a draft", effect: "write" as const },
    { name: "task.create", description: "A reminder at a time", effect: "write" as const },
  ];
  const prompt = buildPlannerSystemPrompt(tools);
  assert(prompt.includes("The order is the catalog's, not a ranking"), "the list does not say what its order means");
  assert(prompt.includes("do not read a list you do not recognise as an answer"), "the sentence that carried v572 is gone");
  assertEquals(prompt.includes("Closest to this message"), false, "the ranking is back in the list");
});

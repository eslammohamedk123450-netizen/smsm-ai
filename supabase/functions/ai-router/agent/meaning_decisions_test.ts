// supabase/functions/ai-router/agent/meaning_decisions_test.ts
//
// The two decisions that left the code, pinned in both directions.
//
// The picture and the search used to be decided by word lists before any model read the sentence:
// requestedImage sent a picture request straight to the skill, and shouldSearchWeb ran the search as
// the turn's first step with the whole sentence as the query. Both are the model's choice now. What
// these tests hold is that the choice is reachable and that the failure each matcher was protecting
// against did not come back with it:
//   * a sentence that asks for a picture still reaches a surface where the picture tool can be chosen,
//     and a sentence that only mentions a picture does not carry that tool;
//   * a live question still reaches a surface with web.search on it and no step is forced, and a
//     sentence that only mentions today does not search;
//   * a draft that says it searched when no search ran is refused.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { classifyPreRoute } from "./pre_route.ts";
import { capabilityDoorTool, doorToolsFor, resolveRoute } from "./capability_door.ts";
import { familySkillIds, familySkillTools, offeredSkillIds } from "./skill_tools.ts";
import { runAgentLoop, type AgentDecision, type AgentTool } from "./orchestrator.ts";
import { claimsSearchRan, guardSearchClaims } from "./search_answer.ts";
import { guardPictureClaims } from "../file_delivery.ts";
import { getAgentTools } from "./tool_registry.ts";

const PICTURE_ASK = "اعمل لي صورة قطة بتشرب قهوة على البحر";
const PICTURE_MENTION = "الصورة دي حلوة";

function scripted(decisions: AgentDecision[]) {
  const seen: number[] = [];
  return {
    seen,
    plan: async (): Promise<AgentDecision> => {
      seen.push(seen.length);
      const next = decisions.shift();
      if (!next) throw new Error("planner ran out of script");
      return next;
    },
  };
}

Deno.test("a picture that is asked for reaches the model, and its skill is one door call away", async () => {
  // Nothing is dispatched before a model reads the sentence.
  assertEquals(classifyPreRoute(PICTURE_ASK), null);
  // And the capability is reachable: the door's menu names the generator, and its family carries it.
  assert(offeredSkillIds().includes("media.image_generate"), "the picture skill is not in the door's menu");
  assert(familySkillIds("media").includes("media.image_generate"), "the media family does not carry the generator");

  // The choice runs end to end: the model opens the media family, picks the generator, and gets the file.
  const tools: AgentTool[] = [capabilityDoorTool(), ...familySkillTools("media")];
  const planner = scripted([
    { action: "tool", tool: "capability.open", input: { skill: "media.image_generate" } },
    { action: "tool", tool: "media.image_generate", input: { prompt: "قطة بتشرب قهوة على البحر" } },
    { action: "respond", answer: "اتفضل الصورة" },
  ]);
  const ran: string[] = [];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: PICTURE_ASK }],
    tools,
    plan: planner.plan,
    execute: async (tool) => {
      ran.push(tool);
      return { ok: true, files: [{ name: "image", url: "https://example.com/cat.png" }] };
    },
    toolWorkRequired: () => true,
  });
  assertEquals(result.status, "completed");
  assertEquals(ran, ["capability.open", "media.image_generate"]);
});

Deno.test("a picture that is only mentioned opens nothing", () => {
  // The words decide nothing in either direction now. A sentence that mentions a picture and a
  // sentence that asks for one arrive at the same surface - the door - and the model chooses.
  assertEquals(classifyPreRoute(PICTURE_MENTION), null);
  assertEquals(doorToolsFor(resolveRoute({ text: PICTURE_MENTION })).map((tool) => tool.name), []);
  assertEquals(doorToolsFor(resolveRoute({ text: PICTURE_ASK })).map((tool) => tool.name), []);
});

Deno.test("a live question reaches the model with the search tool on its surface, and no step is forced", async () => {
  // The tool is on the built-in surface whenever the account can spend a search, and the planner is
  // the one that decides. Step 0 used to return web.search with the whole sentence as the query,
  // without asking the planner at all; the script here answers at step 0, which it could not do then.
  const searchable = getAgentTools({ "web.search": true }).map((tool) => tool.name);
  assertEquals(searchable.includes("web.search"), true);

  const planner = scripted([{ action: "respond", answer: "لازم أدور على النت، أقولك أدور؟" }]);
  const ran: string[] = [];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "الدولار بكام النهاردة في مصر؟" }],
    tools: getAgentTools({ "web.search": true }),
    plan: planner.plan,
    execute: async (tool) => {
      ran.push(tool);
      return { ok: true };
    },
    // False on purpose: the no-tool correction would ask a second time, and this test is about the
    // first step. A forced search would have produced a tool step instead of a plan call.
    toolWorkRequired: () => false,
  });
  assertEquals(result.status, "completed");
  assertEquals(ran, [], "a search ran without the planner choosing it");
  assertEquals(planner.seen.length, 1, "the planner was bypassed on the first step");
});

Deno.test("a sentence that only mentions today does not search", async () => {
  const planner = scripted([{ action: "respond", answer: "إيه اللي حصل في المقابلة؟" }]);
  const ran: string[] = [];
  await runAgentLoop({
    messages: [{ role: "user", content: "النهاردة قابلت محمد واتكلمنا شوية" }],
    tools: getAgentTools({ "web.search": true }),
    plan: planner.plan,
    execute: async (tool) => {
      ran.push(tool);
      return { ok: true };
    },
    toolWorkRequired: () => false,
  });
  assertEquals(ran, []);
});

Deno.test("a draft that says it searched when it did not is refused", () => {
  for (const claim of [
    "بحثت على النت ولقيت السعر 54 جنيه.",
    "من نتايج البحث، الدولار حوالي 54.",
    "I searched the web and the rate is 54.",
  ]) {
    assertEquals(claimsSearchRan(claim), true, `not read as a claim: ${claim}`);
    const guarded = guardSearchClaims(claim, false, true);
    assertEquals(guarded.withheld, true, `served anyway: ${claim}`);
    assertEquals(guarded.content.includes("54"), false, "the number survived the refusal");
  }
  // A turn that did search keeps its own words.
  const honest = "بحثت ولقيت السعر 54 جنيه على صفحة البنك.";
  assertEquals(guardSearchClaims(honest, true, true).withheld, false);
  // And an answer that never mentions searching is untouched, with or without a search.
  const plain = "الدولار بيتحرك، وأفضل حاجة تتأكد من البنك.";
  assertEquals(guardSearchClaims(plain, false, true).withheld, false);
});

Deno.test("a reply that claims a picture it did not make is cleaned", () => {
  const claimed = "اتفضل الصورة اللي طلبتها 🖼️\n\n![](https://example.com/fake.png)";
  const guarded = guardPictureClaims(claimed, false, true);
  assertEquals(guarded.changed, true);
  assertEquals(guarded.text.includes("example.com/fake.png"), false, "the invented image link survived");
  assertEquals(guarded.text.includes("ملحوظة"), false, `a note reached the person: ${guarded.text}`);
  assertEquals(guarded.text.trim(), "مش قدرت أطلع الصورة دي فعليًا. لو عايزها جرّب تطلبها تاني.", guarded.text);
  // With a real file the same words stand.
  assertEquals(guardPictureClaims(claimed, true, true).changed, false);
  // A refusal is not a claim.
  const refusal = "مش هأعمل صورة دلوقتي.";
  assertEquals(guardPictureClaims(refusal, false, true).changed, false);
});

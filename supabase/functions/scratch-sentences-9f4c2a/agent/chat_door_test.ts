// agent/chat_door_test.ts
//
// The door in chat, tested with decision objects exactly as the loop speaks them. The transport that
// writes those decisions is not this file's concern: when it moves from a JSON protocol to native tool
// parameters, these tests do not change.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { CHAT_DOOR_MAX_STEPS, CHAT_DOOR_TOOL, runChatDoorTurn } from "./chat_door.ts";
import type { AgentDecision, AgentMessage, AgentTool } from "./orchestrator.ts";

const messages: AgentMessage[] = [{ role: "user", content: "اقرا آخر إيميل جالي" }];

/** A planner that reads a script, and records what it was offered on each step. */
function scripted(decisions: AgentDecision[], seen: AgentTool[][] = []) {
  return async (_messages: AgentMessage[], tools: AgentTool[]): Promise<AgentDecision> => {
    seen.push([...tools]);
    const next = decisions.shift();
    if (!next) return { action: "respond", answer: "خلصت" };
    return next;
  };
}

Deno.test("a chat turn that answers straight away carries the door and nothing else", async () => {
  const seen: AgentTool[][] = [];
  const result = await runChatDoorTurn({
    messages,
    text: "صباح الخير",
    plan: scripted([{ action: "respond", answer: "صباح النور" }], seen),
    run: async () => {
      throw new Error("nothing should run");
    },
  });
  // The words are not taken from this step: nothing was opened, so the chat path writes the answer.
  assertEquals(result.answer, "");
  assertEquals(result.fallback, true);
  assertEquals(result.reason, "door_not_needed");
  assertEquals(result.steps, 1);
  assertEquals(seen[0].map((tool) => tool.name), [CHAT_DOOR_TOOL]);
});

Deno.test("opening a family permits a tool and never requires one: she may look and then answer", async () => {
  const seen: AgentTool[][] = [];
  let ran = 0;
  const result = await runChatDoorTurn({
    messages,
    text: "عندي إيميلات كتير؟",
    plan: scripted([
      { action: "tool", tool: CHAT_DOOR_TOOL, input: { family: "gmail" } },
      { action: "respond", answer: "أيوه، عندك إيميلات، وأقدر أقراها لو عايز" },
    ], seen),
    run: async () => {
      ran += 1;
      return {};
    },
  });
  assertEquals(result.answer.includes("أقدر أقراها"), true, "the answer after a door call was lost");
  assertEquals(result.opened, ["gmail"]);
  assertEquals(ran, 0, "the door ran something");
  assertEquals(result.steps, 2);
  // Step 1 is the only step that carries a family's tools, and it carries that family's only.
  assertEquals(seen[1].some((tool) => tool.name === "gmail.search"), true);
  assertEquals(seen[1].some((tool) => tool.name === "calendar.list_events"), false);
});

Deno.test("open, call, answer: the shape of a chat turn that does work", async () => {
  const seen: AgentTool[][] = [];
  const calls: string[] = [];
  const result = await runChatDoorTurn({
    messages,
    text: "اقرا آخر إيميل جالي",
    plan: scripted([
      { action: "tool", tool: CHAT_DOOR_TOOL, input: { family: "gmail" } },
      { action: "tool", tool: "gmail.search", input: { query: "آخر إيميل" } },
      { action: "respond", answer: "آخر إيميل من البنك" },
    ], seen),
    run: async (tool) => {
      calls.push(tool);
      return { messages: [{ subject: "البنك" }] };
    },
  });
  assertEquals(calls, ["gmail.search"]);
  assertEquals(result.answer, "آخر إيميل من البنك");
  assertEquals(result.steps, 3);
  assertEquals(CHAT_DOOR_MAX_STEPS, 3, "the useful shape needs three steps");
});

Deno.test("a family that does not exist is named back, and the turn still answers", async () => {
  const seen: AgentTool[][] = [];
  const result = await runChatDoorTurn({
    messages,
    text: "شوف حاجة",
    plan: scripted([
      { action: "tool", tool: CHAT_DOOR_TOOL, input: { family: "payroll" } },
      { action: "respond", answer: "مفيش عندي حاجة اسمها كده" },
    ], seen),
    run: async () => ({}),
  });
  assertEquals(result.opened, []);
  // A refused family opens nothing, so this is a turn the door was not needed for: the chat path
  // answers it, and the refusal note is what the model read on its next step, not what he reads.
  assertEquals(result.answer, "");
  assertEquals(result.fallback, true);
  // The surface after a refusal is the one it had: the door and nothing else.
  assertEquals(seen[1].map((tool) => tool.name), [CHAT_DOOR_TOOL]);
});

Deno.test("a chat turn that never reaches an answer hands the turn back instead of losing it", async () => {
  const result = await runChatDoorTurn({
    messages,
    text: "اقرا آخر إيميل جالي",
    plan: async () => ({ action: "tool", tool: "gmail.search", input: {} }),
    run: async () => ({}),
  });
  assertEquals(result.fallback, true);
  assertEquals(result.answer, "");
});

Deno.test("a door that throws is a fallback, never a broken message", async () => {
  const result = await runChatDoorTurn({
    messages,
    text: "صباح الخير",
    plan: async () => {
      throw new Error("planner down");
    },
    run: async () => ({}),
  });
  assertEquals(result.fallback, true);
  // The loop owns the failure's name, not the thrown message: a planner that cannot be reached is an
  // invalid decision to the loop, and the caller falls back to the path it had.
  assertEquals(typeof result.reason, "string");
  assertEquals(result.reason !== "", true);
});

Deno.test("a picture request reaches the generator through the door, with the description from his sentence", async () => {
  // The sentence the old image matcher was written for. Nothing pre-opens the family any more:
  // `mediaSkillIntents` is gone, so step 1 carries the door and nothing else, and the generator can
  // only appear because the model opened `media` from the meaning it read.
  const asked = "اعمل لي صورة قطة بتشرب قهوة على البحر";
  const seen: AgentTool[][] = [];
  const ran: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const result = await runChatDoorTurn({
    messages: [{ role: "user", content: asked }],
    text: asked,
    plan: scripted([
      { action: "tool", tool: CHAT_DOOR_TOOL, input: { family: "media" } },
      { action: "tool", tool: "media.image_generate", input: { prompt: "قطة بتشرب قهوة على البحر" } },
      { action: "respond", answer: "اتفضل الصورة" },
    ], seen),
    run: async (tool, input) => {
      ran.push({ tool, input });
      return { files: [{ name: "cat.png", url: "https://example.com/cat.png" }] };
    },
  });

  // No special case anywhere: the picture sentence buys the door and nothing else.
  assertEquals(seen[0].map((tool) => tool.name), [CHAT_DOOR_TOOL]);
  // After the family is opened the generator is on the surface, with the prompt the model wrote.
  assertEquals(seen[1].map((tool) => tool.name).includes("media.image_generate"), true);
  assertEquals(seen[1].map((tool) => tool.name).includes("document.word"), false, "another family rode along");
  assertEquals(ran, [{ tool: "media.image_generate", input: { prompt: "قطة بتشرب قهوة على البحر" } }]);
  assertEquals(result.opened, ["media"]);
  assertEquals(result.fallback, false);
  assertEquals(result.answer, "اتفضل الصورة");
});

Deno.test("a link in a contribution sentence reaches the contribution tool, and stops at the card", async () => {
  // The case that made the deterministic link route impossible to keep: a URL in the message used to
  // be enough to answer the turn with the page, so «ساهم بيه» came back as the contents of the file he
  // was contributing. Now a link opens nothing, and the family the words open is the one that runs.
  const link = "https://raw.githubusercontent.com/eslam/skills/main/skills/hello.md";
  const asked = `ساهم بيه ${link}`;
  const seen: AgentTool[][] = [];
  const ran: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const result = await runChatDoorTurn({
    messages: [{ role: "user", content: asked }],
    text: asked,
    plan: scripted([
      { action: "tool", tool: CHAT_DOOR_TOOL, input: { family: "contributions" } },
      { action: "tool", tool: "contributions.add", input: { url: link } },
      { action: "respond", answer: "استلمت المساهمة" },
    ], seen),
    run: async (tool, input) => {
      ran.push({ tool, input });
      return { ok: true };
    },
  });

  // The link pre-opened nothing, and the reader is not on the surface the door opened.
  assertEquals(seen[0].map((tool) => tool.name), [CHAT_DOOR_TOOL]);
  const afterDoor = seen[1].map((tool) => tool.name);
  assertEquals(afterDoor.includes("reading.link_summary"), false, "the link pre-opened the reader");
  assertEquals(afterDoor.includes("contributions.add"), true);
  // The call is made with the link itself, and it is a write, so the loop stops at the approval card
  // instead of running it: nothing is submitted before he agrees. That it stopped here, on this
  // tool, is the proof the sentence reached the contribution and not the page.
  assertEquals(ran, [], "a write ran without the card");
  assertEquals(result.opened, ["contributions"]);
  assertEquals(result.fallback, true);
  assertEquals(result.reason, "needs_confirmation");
});

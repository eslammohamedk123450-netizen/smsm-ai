// The guard that makes the direct path's rules worth something.
//
// Measured on the direct path at 15 Dec 23:55 with task.create on her surface: «أنا مش هتقدر أذكرك
// بعد عشر دقايق، لأني مفيش عندي مؤقت أو تنبيهات بتشتغل في الخلفية», and no row. These tests are that
// turn, and the two decisions the owner made about it: one nudge when the tool exists, the honest
// sentence when it does not, and never two nudges.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { directPathWorkGuard, NO_WORK_SENTENCE, nudgeMessage, suggestedToolFor, suggestedToolMatch } from "./direct_loop_work_guard.ts";

const SURFACE = ["document.read", "web.search", "task.create", "memory.save", "work.open"];
const REMINDER = "فكرني بعد عشر دقايق أتصل بأمي";
const CHAT = "إزيك يا سولينا، عامل ايه النهاردة؟";

Deno.test("the sentence she actually said gets one nudge naming the tool she had", () => {
  const verdict = directPathWorkGuard({ userText: REMINDER, surface: SURFACE, stopped: "answered", steps: [] });
  assertEquals(verdict.kind, "nudge");
  if (verdict.kind !== "nudge") return;
  assertEquals(verdict.tool, "task.create");
  assert(verdict.message.includes("task.create"), "the nudge names the tool");
  assert(verdict.message.includes("مش موجودة عندك"), "and forbids the incapability claim");
});

Deno.test("no tool on the surface means the honest sentence, not a second turn", () => {
  const verdict = directPathWorkGuard({ userText: REMINDER, surface: [], stopped: "answered", steps: [] });
  assertEquals(verdict.kind, "refuse");
  if (verdict.kind !== "refuse") return;
  assertEquals(verdict.sentence, NO_WORK_SENTENCE);
  assert(!verdict.sentence.includes("تاني"), "no retry question: the floors rule is one rule");
});

Deno.test("the second nudge is never spent: after one, the honest sentence stands", () => {
  const verdict = directPathWorkGuard({ userText: REMINDER, surface: SURFACE, stopped: "answered", steps: [], nudged: true });
  assertEquals(verdict.kind, "refuse");
});

Deno.test("a step that ran is work done, and a step that failed is an answer he already saw", () => {
  assertEquals(
    directPathWorkGuard({ userText: REMINDER, surface: SURFACE, stopped: "answered", steps: [{ status: "ok", tool: "task.create" }] }).kind,
    "answer",
  );
  assertEquals(
    directPathWorkGuard({ userText: REMINDER, surface: SURFACE, stopped: "answered", steps: [{ status: "failed", tool: "task.create" }] }).kind,
    "answer",
  );
});

Deno.test("a turn that asked for no work is never touched", () => {
  assertEquals(directPathWorkGuard({ userText: CHAT, surface: SURFACE, stopped: "answered", steps: [] }).kind, "answer");
});

Deno.test("the guard's own bookkeeping row is not mistaken for work", () => {
  assertEquals(
    directPathWorkGuard({
      userText: REMINDER,
      surface: SURFACE,
      stopped: "answered",
      steps: [{ status: "ok", tool: "work_guard.nudge" }],
      nudged: true,
    }).kind,
    "refuse",
  );
});

Deno.test("every nudge names the word that fired it, because the net is wide on purpose", () => {
  const match = suggestedToolMatch("فكرني بعد عشر دقايق", SURFACE);
  assertEquals(match?.tool, "task.create");
  assert(match?.trigger.includes("فكرني"), `the trigger is recorded: ${match?.trigger}`);
  assertEquals(match?.job, "reminder");
  // The wide words that will produce false nudges in ordinary chat, recorded rather than guessed at.
  assertEquals(suggestedToolMatch("الجو النهاردة حر", SURFACE)?.trigger, "الجو");
  assertEquals(suggestedToolMatch("سعر البنزين زاد", SURFACE)?.trigger, "سعر");
});

Deno.test("each job names its own tool, and a job with no tool names none", () => {
  assertEquals(suggestedToolFor("ابحث لي عن سعر الدولار", SURFACE), "web.search");
  assertEquals(suggestedToolFor("اقرا الملف ده وقولي فيه إيه", SURFACE), "document.read");
  assertEquals(suggestedToolFor("احفظ إن الاجتماع يوم التلات", SURFACE), "memory.save");
  assertEquals(suggestedToolFor("فكرني بعد ساعة", []), null);
  assertEquals(suggestedToolFor("ابحث لي عن سعر الدولار", ["task.create"]), null);
  assert(nudgeMessage("task.create").includes("task.create"));
});

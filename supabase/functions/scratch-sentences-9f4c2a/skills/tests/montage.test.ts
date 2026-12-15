// Montage family: before anything is rendered, the plan has to be one the engine can actually make.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

Deno.test("montage.plan: reports the real final duration of a plan it accepted", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill(
    "montage.plan",
    { title: "فيلم قصير", timeline: [{ type: "video", file: "a.mp4", seconds: 10 }, { type: "image", file: "b.jpg", seconds: 8 }] },
    ctx,
  );
  assertEquals(result.ok, true, result.text);
  const plan = result.data as { seconds: number; shots: number };
  // 10 + 8, minus one 1-second transition.
  assertEquals(plan.seconds, 17);
  assertEquals(plan.shots, 2);
  assert(result.text.includes("17"), result.text);
});

Deno.test("montage.plan: refuses a plan over the engine's limits", async () => {
  const nine = Array.from({ length: 9 }, (_, index) => ({ type: "video", file: `${index}.mp4`, seconds: 5 }));
  const tooMany = await runSkill("montage.plan", { timeline: nine }, stubCtx().ctx);
  assertEquals(tooMany.ok, false);
  assertEquals(tooMany.refused, "invalid_plan");

  const tooLong = await runSkill("montage.plan", { timeline: [{ type: "video", file: "a.mp4", seconds: 45 }] }, stubCtx().ctx);
  assertEquals(tooLong.refused, "invalid_plan");

  const tooMuch = await runSkill(
    "montage.plan",
    { timeline: [{ type: "video", file: "a.mp4", seconds: 30 }, { type: "video", file: "b.mp4", seconds: 30 }, { type: "video", file: "c.mp4", seconds: 30 }] },
    stubCtx().ctx,
  );
  assertEquals(tooMuch.refused, "invalid_plan");
});

Deno.test("montage.plan: a clip with no duration is refused, not counted as zero", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill(
    "montage.plan",
    { timeline: [{ type: "video", file: "a.mp4" }, { type: "video", file: "b.mp4" }] },
    ctx,
  );
  assertEquals(result.ok, false, `a plan with no durations was accepted: ${result.text}`);
  assertEquals(result.refused, "invalid_plan");
});

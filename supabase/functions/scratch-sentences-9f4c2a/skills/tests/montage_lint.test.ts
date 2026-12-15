// Montage: the two rules from the upstream video-animatic linter that our plan model can actually
// enforce - a caption that leaves before it can be read, and a film that overruns its target.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

Deno.test("montage.plan: a caption that cannot be read in its shot is refused by name", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill(
    "montage.plan",
    {
      title: "فيلم",
      timeline: [{
        type: "video",
        file: "a.mp4",
        seconds: 1,
        caption: "ده نص طويل أوي مش هيتقرأ في ثانية واحدة أبداً على الشاشة",
      }],
    },
    ctx,
  );
  assert(!result.ok, "a caption nobody can read in one second was accepted");
  assert(result.text.includes("ثانية"), result.text);
  assert(result.text.includes("a.mp4"), "the refusal must name the shot");
});

Deno.test("montage.plan: a caption with time to be read is accepted", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill(
    "montage.plan",
    {
      title: "فيلم",
      timeline: [{ type: "video", file: "a.mp4", seconds: 6, caption: "سطر واحد قصير" }],
    },
    ctx,
  );
  assert(result.ok, result.text);
});

Deno.test("montage.plan: a plan that overruns its target length says so", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill(
    "montage.plan",
    {
      title: "فيلم",
      target_seconds: 10,
      timeline: [
        { type: "video", file: "a.mp4", seconds: 12 },
        { type: "video", file: "b.mp4", seconds: 12 },
      ],
    },
    ctx,
  );
  assert(!result.ok, "a 24-second film passed a 10-second target");
  assert(result.text.includes("المدة"), result.text);
});

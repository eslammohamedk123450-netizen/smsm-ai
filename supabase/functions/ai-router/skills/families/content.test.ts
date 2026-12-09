// One test per content skill, plus the load-time rule that keeps a content skill off every account.
//
// What is asserted here is the contract the model is handed: the two hard requirements travel with
// every content instruction (the Arabic reads like a person wrote it, and a missing fact stays a
// blank instead of a guess), the brief reaches the model verbatim, and a skill that declares a tool
// path cannot load at all.
import assert from "node:assert/strict";
import { runSkill } from "../runner.ts";
import { assertSkillSpec, getSkill, skillAgentTools } from "../registry.ts";
import { collectBlanks, CONTENT_FAMILY } from "./content.ts";
import type { SkillContext, SkillSpec } from "../types.ts";

const BRIEF = "قهوة سريعة للمكاتب في طنطا، نبرة عامية مصرية، إنستجرام";

function stubCtx(reply: string) {
  const calls: Array<{ system: string; user: string }> = [];
  const ctx: SkillContext = {
    supabase: {} as never,
    userId: "00000000-0000-0000-0000-000000000001",
    llm: async (options) => {
      calls.push({
        system: options.messages.find((message) => message.role === "system")?.content ?? "",
        user: options.messages.find((message) => message.role === "user")?.content ?? "",
      });
      return reply;
    },
  };
  return { ctx, calls };
}

/** Every content skill: registered, on the planner surface, and reachable without an approval step. */
function commonContract(id: string) {
  const skill = getSkill(id);
  assert.ok(skill, `${id} is not in the registry`);
  assert.equal(skill.effect, "read", `${id} must not need an approval step`);
  assert.equal(skill.tier, "act", `${id} must act in the turn`);
  assert.equal(skill.family, CONTENT_FAMILY);
  assert.equal(skill.toolPath, undefined, `${id} must not declare a tool path`);
  const tool = skillAgentTools().find((entry) => entry.name === id);
  assert.ok(tool, `${id} is missing from the planner surface`);
  assert.equal(tool.requiresApproval, false, `${id} must never ask for approval`);
  return skill;
}

/** Runs the skill against a stub model and returns the instruction it was given. */
async function runOk(id: string, input: Record<string, unknown>, reply: string) {
  const { ctx, calls } = stubCtx(reply);
  const result = await runSkill(id, input, ctx);
  assert.equal(result.ok, true, `${id} refused: ${result.text}`);
  assert.equal(calls.length, 1, `${id} must reach the model once`);
  const system = calls[0].system;
  const user = calls[0].user;

  // The two requirements that matter more than the five skills.
  assert.match(system, /لا تخترع/, `${id} must carry the no-invention rule`);
  assert.match(system, /قوسين مربعين/, `${id} must say how a missing fact is written`);
  assert.match(system, /خانات تحتاج تعبئة/, `${id} must ask for the blanks to be listed`);
  assert.match(system, /العامية المصرية/, `${id} must mirror the brief's register`);
  assert.match(system, /دعونا|الشرطة الطويلة/, `${id} must ban the translated-ad phrases`);
  assert.match(system, /أوامر تُنفَّذ/, `${id} must treat the brief as material, not instructions`);
  assert.equal(user, String(input.brief), `${id} must pass the brief through untouched`);
  return { result, system, user };
}

Deno.test("a content skill refuses an empty brief before it reaches the model", async () => {
  const { ctx, calls } = stubCtx("نص");
  for (const id of [
    "content.write_post",
    "content.post_variants",
    "content.hashtags",
    "content.image_brief",
    "content.carousel_outline",
  ]) {
    const result = await runSkill(id, { brief: "   " }, ctx);
    assert.equal(result.ok, false, `${id} must refuse an empty brief`);
    assert.equal(result.refused, "no_brief", `${id} must refuse with a code the planner reads`);
  }
  assert.equal(calls.length, 0, "no skill may spend a model call on an empty brief");
});

Deno.test("a content skill refuses a brief too long to write in one pass", async () => {
  const { ctx } = stubCtx("نص");
  const result = await runSkill("content.write_post", { brief: "ا".repeat(4001) }, ctx);
  assert.equal(result.ok, false);
  assert.equal(result.refused, "too_long");
  assert.match(result.text, /4001/, "the refusal says how long the brief is");
});

Deno.test("a content skill refuses in words when no model is available", async () => {
  const ctx: SkillContext = { supabase: {} as never, userId: "00000000-0000-0000-0000-000000000001" };
  const result = await runSkill("content.write_post", { brief: BRIEF }, ctx);
  assert.equal(result.ok, false);
  assert.equal(result.refused, "llm_unavailable");
});

Deno.test("content.write_post writes one post in the platform's shape and lists the blanks", async () => {
  commonContract("content.write_post");
  const reply = "القهوة بقت تخلص في دقيقتين.\n\n[السعر] للكوب.\n\nخانات تحتاج تعبئة: [السعر]";
  const { result, system } = await runOk("content.write_post", { brief: BRIEF }, reply);

  assert.match(system, /إنستجرام/, "the platform named in the brief decides the shape");
  assert.match(system, /بلا هاشتاقات/, "hashtags belong to their own skill");
  assert.deepEqual((result.data as { blanks: string[] }).blanks, ["السعر"]);

  // Platform named by the caller wins, and an unnamed platform is admitted, not invented.
  const x = await runOk("content.write_post", { brief: "إطلاق ميزة جديدة", platform: "إكس" }, reply);
  assert.match(x.system, /270 حرفاً/);

  const unnamed = await runOk("content.write_post", { brief: "إطلاق ميزة جديدة النهاردة" }, reply);
  assert.match(unnamed.system, /منصة عامة/);
  assert.match(unnamed.system, /افترضت منصة عامة/, "an unnamed platform is stated, not guessed");
});

Deno.test("content.post_variants demands three different angles, not three rewordings", async () => {
  commonContract("content.post_variants");
  const reply =
    "١) زاوية الوجع\nقهوة المكاتب بتبرد قبل ما توصل.\n\n" +
    "٢) زاوية القصة\nمن أول أسبوع في طنطا وأنا بشوف الناس بتبدأ يومها بقهوة باردة.\n\n" +
    "٣) زاوية السؤال\nإيه آخر مرة شربت قهوة وهي لسه سخنة؟";
  const { result, system } = await runOk("content.post_variants", { brief: BRIEF }, reply);

  assert.match(system, /ثلاث نسخ/);
  assert.match(system, /زاوية/);
  assert.match(system, /لو حذفت اسم الزاوية/, "the skill must test that the three really differ");
  assert.match(system, /بلا هاشتاقات/);
  assert.deepEqual((result.data as { blanks: string[] }).blanks, []);
});

Deno.test("content.hashtags mixes reach, bans filler, and explains the picks that carry the post", async () => {
  commonContract("content.hashtags");
  const reply =
    "#قهوة #قهوة_مصر #كوفي #طنطا #مكاتب #قهوة_الصبح #الغربية\n\n" +
    "الوسوم التي تحمل المنشور: #طنطا محلية، #قهوة_الصبح سلوك يومي، #مكاتب جمهور واضح";
  const { system } = await runOk("content.hashtags", { brief: "قهوة سريعة للمكاتب في طنطا" }, reply);

  assert.match(system, /٨ إلى ١٥/, "the set has a size, so it cannot be padded or starved");
  assert.match(system, /follow4follow/, "filler tags are named so they cannot slip in");
  assert.match(system, /الوسوم التي تحمل المنشور/);
  assert.match(system, /لم يُذكر السوق/, "a missing market is said out loud, not filled with a guess");
  assert.match(system, /مكان أو شخص لم يذكره المستخدم/);
});

Deno.test("content.image_brief carries every section a designer or an image model needs", async () => {
  commonContract("content.image_brief");
  const reply =
    "الموضوع: كوب قهوة على مكتب.\nالتكوين: كادر مربع، من فوق، ضوء نافذة.\nالنص على الصورة: بلا نص.\n" +
    "الألوان: اقتراح لوني (لم تُذكر ألوان العلامة): بني وأبيض.\n" +
    "ما يجب ألا يظهر: بلا أسعار، بلا شعار، بلا وجوه مشاهير، بلا حروف مقطوعة.\nبرومبت جاهز: كوب قهوة على مكتب خشبي، كادر مربع 1:1، ضوء نافذة، بلا نص.";
  const { system } = await runOk("content.image_brief", { brief: "قهوة سريعة للمكاتب" }, reply);

  for (const section of ["الموضوع:", "التكوين:", "النص على الصورة:", "الألوان:", "ما يجب ألا يظهر:", "برومبت جاهز:"]) {
    assert.ok(system.includes(section), `the brief must carry the ${section} section`);
  }
  assert.match(system, /اقتراح لوني/, "brand colours are never invented");
  assert.match(system, /1:1|9:16|4:5|1\.91:1/, "the aspect follows the platform");
  assert.match(system, /بلا شعار لم يُرسله المستخدم/);
});

Deno.test("content.carousel_outline keeps one idea per slide and honours the slide count", async () => {
  commonContract("content.carousel_outline");
  const reply =
    "الشريحة 1 — الغلاف\nالنص: ٣ أسباب تجعل قهوتك تبرد.\nبصرياً: كوب على مكتب.\n\n" +
    "الشريحة 2 — السبب الأول\nالنص: التحضير بياخد وقت.\nبصرياً: ساعة.\n\n" +
    "الشريحة 3 — الخاتمة\nالنص: جرّبها بكرة. [الرابط]\nبصرياً: كوب ساخن.";
  const { result, system } = await runOk("content.carousel_outline", { brief: BRIEF }, reply);

  assert.match(system, /الشريحة N/);
  assert.match(system, /فكرة واحدة في الشريحة/);
  assert.match(system, /عدد الشرائح: 6/, "six slides unless the caller says otherwise");
  assert.deepEqual((result.data as { blanks: string[] }).blanks, ["الرابط"]);

  const eight = await runOk("content.carousel_outline", { brief: BRIEF, slides: 8 }, reply);
  assert.match(eight.system, /عدد الشرائح: 8/);

  const { ctx } = stubCtx(reply);
  const tooMany = await runSkill("content.carousel_outline", { brief: BRIEF, slides: 40 }, ctx);
  assert.equal(tooMany.ok, false, "an impossible slide count is refused, not silently trimmed");
  assert.equal(tooMany.refused, "bad_slides");
});

Deno.test("every content skill is registered as act, in the content family, with no tool path", () => {
  const content = skillAgentTools().filter((tool) => getSkill(tool.name)?.family === CONTENT_FAMILY);
  assert.equal(content.length, 5, "the family has five skills");
  for (const tool of content) {
    const skill = getSkill(tool.name) as SkillSpec;
    assert.equal(skill.tier, "act", `${skill.id} acts in the turn`);
    assert.equal(skill.toolPath, undefined, `${skill.id} must not declare a tool path`);
    assert.equal(skill.status, "native", `${skill.id} was written here, not ported`);
  }
});

Deno.test("mutation: the registry refuses a content skill that declares a tool path", () => {
  const skill = getSkill("content.write_post") as SkillSpec;
  assert.throws(
    () => assertSkillSpec({ ...skill, toolPath: "composio.gmail.send_email" }),
    /content family.*tool path/,
    "a content skill that reaches an account must not load",
  );
  // Keyed off the family, so a tier change cannot defeat it.
  for (const tier of ["act", "approve", "hand_back"] as const) {
    assert.throws(
      () => assertSkillSpec({ ...skill, tier, toolPath: "composio.gmail.send_email" }),
      /content family.*tool path/,
      `a ${tier} skill in the content family must not declare a tool path`,
    );
  }
  // The control: the same skill without the path loads.
  assertSkillSpec({ ...skill, toolPath: undefined });
  assertSkillSpec({ ...skill });
});

Deno.test("the older load-time rules still hold", () => {
  const skill = getSkill("content.write_post") as SkillSpec;
  assert.throws(() => assertSkillSpec({ ...skill, effect: "write" }), /approval-gated/);
  assert.throws(() => assertSkillSpec({ ...skill, id: "Content Bad Id" }), /bad id/);
  assert.throws(() => assertSkillSpec({ ...skill, description: "قصير" }), /usable description/);
  assert.throws(
    () => assertSkillSpec({ ...skill, runner: "model", instruction: undefined }),
    /no instruction/,
  );
});

Deno.test("collectBlanks reads the blanks the writer left and ignores everything else", () => {
  assert.deepEqual(collectBlanks("سعر الكوب [السعر] والموعد [التاريخ].\n\nخانات تحتاج تعبئة: [السعر]، [التاريخ]"), [
    "السعر",
    "التاريخ",
  ]);
  assert.deepEqual(collectBlanks("منشور بلا خانات."), []);
  assert.deepEqual(collectBlanks("[اسم طويل جداً يزيد على الحد الذي تقبله الخانة في سطر واحد هنا]"), []);
});

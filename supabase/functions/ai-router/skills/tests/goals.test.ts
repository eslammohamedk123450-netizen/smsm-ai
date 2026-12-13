// أهدافي and the agent's own name, run the way the loop runs them: through the registry, through
// `runSkill`, and through the tool list the planner actually receives.
//
// Nothing here touches a database. The fake client records every RPC name and argument, so a test
// can assert the exact call the skill makes and can prove what the text handed back to the model
// says — including that a goal the person never set is never named.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { getSkill, SKILLS } from "../registry.ts";
import { runSkill } from "../runner.ts";
import type { SkillContext } from "../types.ts";
import { getAgentToolsFromDatabase } from "../../agent/tool_registry.ts";
import { goalsTools } from "../../../_shared/goals.ts";
import { buildGoalsPrompt, buildPersonaPrompt, personaIdentityAnswer } from "../../../_shared/goals_context.ts";
import type { GoalRow } from "../../../_shared/goals.ts";

const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const GOAL_ID = "0f3d1c1a-5a1e-4b7c-9b1a-2f2b9d4f6c11";

interface Call { name: string; args: Record<string, unknown> }

function goalRow(overrides: Partial<GoalRow> = {}): GoalRow {
  return {
    id: GOAL_ID,
    title: "أتعلم إنجليزي",
    detail: "كل يوم شوية",
    unit: "كلمة",
    target_value: 500,
    current_value: 120,
    status: "active" as const,
    progress_pct: 24,
    checkin_count: 3,
    last_checkin_day: "2026-12-12",
    checked_in_today: false,
    streak: 2,
    started_on: "2026-12-01",
    ...overrides,
  };
}

function fakeDb(rows: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const supabase = {
    rpc: (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args });
      if (name === "suly_service_goals") {
        return Promise.resolve({ data: rows.goals ?? [goalRow()], error: null });
      }
      if (name === "suly_service_goal") {
        return Promise.resolve({
          data: rows.goal ?? { ...goalRow(), checkins: [{ day: "2026-12-12", note: "عشر دقايق", value: 120, created_at: "2026-12-12T20:00:00Z" }] },
          error: null,
        });
      }
      if (name === "suly_service_goal_create") {
        return Promise.resolve({ data: rows.created ?? goalRow({ title: String(args.p_title ?? ""), current_value: 0, progress_pct: 0, checkin_count: 0, streak: 0 }), error: null });
      }
      if (name === "suly_service_goal_update") {
        return Promise.resolve({ data: rows.updated ?? goalRow({ current_value: Number(args.p_current ?? 120) }), error: null });
      }
      if (name === "suly_service_goal_checkin") {
        return Promise.resolve({
          data: rows.checked ?? goalRow({ checked_in_today: true, checkin_count: 4, streak: 3 }),
          error: null,
        });
      }
      if (name === "suly_service_agent_persona") {
        return Promise.resolve({ data: rows.persona ?? { name: null, personality: null, updated_at: null }, error: null });
      }
      if (name === "suly_service_agent_persona_set") {
        return Promise.resolve({
          data: {
            name: args.p_name ?? rows.personaName ?? null,
            personality: args.p_personality ?? rows.personaPersonality ?? null,
            updated_at: "2026-12-13T00:00:00Z",
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: { message: `unexpected rpc ${name}` } });
    },
    from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }),
  };
  return { calls, supabase };
}

function ctxFor(supabase: unknown): SkillContext {
  return { supabase, userId: UID };
}

Deno.test("goals.list: says where he is, what his streak is, and that today is still open", async () => {
  const db = fakeDb();
  const result = await runSkill("goals.list", {}, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assert(result.text.includes("أتعلم إنجليزي"), "names the goal as he wrote it");
  assert(result.text.includes("120 من 500 كلمة"), "shows the number against the target, with its unit");
  assert(result.text.includes("24%"), "shows the percentage");
  assert(result.text.includes("متتابع 2 يوم"), "shows the streak");
  assert(result.text.includes("لسه ما اتسجلتش متابعة النهاردة"), "says today is still open");
  assertEquals(db.calls.map((call) => call.name), ["suly_service_goals"]);
  assertEquals(db.calls[0].args.p_user_id, UID, "scoped to the account the router resolved, not to a model argument");
});

Deno.test("goals.list: an account with no goals is offered one, and nothing is invented", async () => {
  const db = fakeDb({ goals: [] });
  const result = await runSkill("goals.list", {}, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assert(result.text.includes("مفيش أهداف"), "says plainly that there are none");
  assert(result.text.includes("عايز توصل لإيه"), "offers to record one instead of stopping");
});

Deno.test("goals.list: an unapplied migration is named as that, not reported as an empty list", async () => {
  const broken = {
    rpc: () => Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.suly_service_goals" } }),
  };
  const result = await runSkill("goals.list", {}, ctxFor(broken));
  assertEquals(result.ok, false);
  assertEquals(result.refused, "goals_not_provisioned");
  assert(result.text.includes("مش متطبّقة"), "says the tables are not there yet");
  assert(!result.text.includes("مفيش أهداف"), "does not claim he has no goals when it could not read them");
});

Deno.test("goals.create: saves the goal he described and answers with the row it saved", async () => {
  const db = fakeDb();
  const result = await runSkill("goals.create", {
    title: "أجري ٣ كيلو كل أسبوع",
    unit: "كيلو",
    target: 100,
  }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  const create = db.calls.find((call) => call.name === "suly_service_goal_create");
  assert(create, "writes through the service function");
  assertEquals(create!.args.p_user_id, UID);
  assertEquals(create!.args.p_title, "أجري ٣ كيلو كل أسبوع");
  assertEquals(create!.args.p_target, 100);
  assertEquals(create!.args.p_unit, "كيلو");
  assert(result.text.includes("سجّلت الهدف"), "confirms it was written");
  assert(result.text.includes("أهدافي"), "tells him where he will see it");
  assertEquals((result.data as Record<string, unknown>).goal !== undefined, true, "the saved row travels with the answer");
});

Deno.test("goals.create: a goal with no title is refused before anything is written", async () => {
  const db = fakeDb();
  const result = await runSkill("goals.create", { title: "   " }, ctxFor(db.supabase));
  assertEquals(result.ok, false);
  assertEquals(result.refused, "goal_title_required");
  assert(result.text.includes("عايز توصل لإيه"), "asks the question instead of saving a blank goal");
  assertEquals(db.calls.length, 0, "no write reached the database");
});

Deno.test("goals.update: moves the number on the goal he named in his own words", async () => {
  const db = fakeDb();
  const result = await runSkill("goals.update", { goal: "إنجليزي", current: 240 }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  const update = db.calls.find((call) => call.name === "suly_service_goal_update");
  assert(update, "updates the row it matched");
  assertEquals(update!.args.p_goal_id, GOAL_ID, "the title he said resolves to the real id");
  assertEquals(update!.args.p_current, 240);
  assertEquals(update!.args.p_status, null, "a number alone does not change the state by hand");
  assert(result.text.includes("حدّثت"), "says what it did");
});

Deno.test("goals.update: a name that fits two goals asks which one instead of picking one", async () => {
  const db = fakeDb({
    goals: [
      goalRow({ id: "a", title: "أتعلم إنجليزي" }),
      goalRow({ id: "b", title: "أتعلم إنجليزي للمقابلات" }),
    ],
  });
  const result = await runSkill("goals.update", { goal: "إنجليزي", current: 10 }, ctxFor(db.supabase));
  assertEquals(result.ok, false);
  assertEquals(result.refused, "goal_not_found");
  assert(result.text.includes("مش عارف تقصد أنهي هدف"), "asks, rather than writing to a guess");
  assert(result.text.includes("للمقابلات"), "shows him the candidates");
  assertEquals(db.calls.filter((call) => call.name === "suly_service_goal_update").length, 0, "nothing was written");
});

Deno.test("goals.checkin: records today once and reports the streak the row came back with", async () => {
  const db = fakeDb();
  const result = await runSkill("goals.checkin", { goal: "أتعلم إنجليزي", note: "عشر دقايق", value: 130 }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  const checkin = db.calls.find((call) => call.name === "suly_service_goal_checkin");
  assert(checkin);
  assertEquals(checkin!.args.p_goal_id, GOAL_ID);
  assertEquals(checkin!.args.p_note, "عشر دقايق");
  assertEquals(checkin!.args.p_value, 130);
  assert(result.text.includes("سجّلت متابعة النهاردة"), "confirms today is recorded");
  assert(result.text.includes("متتابع 3 يوم"), "reads the streak from the saved row, not from the request");
});

Deno.test("goals.checkin: a second check-in the same day updates that day and says so", async () => {
  const db = fakeDb({ checked: goalRow({ checked_in_today: true, checkin_count: 4, streak: 3, current_value: 150 }) });
  const result = await runSkill("goals.checkin", { goal: GOAL_ID, note: "كمّلت شوية كمان" }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assertEquals(db.calls.filter((call) => call.name === "suly_service_goal_checkin").length, 1);
  assert(result.text.includes("150 من 500"), "the number is the one that came back from the row");
});

Deno.test("persona.get: says plainly that the agent has no name of its own yet", async () => {
  const db = fakeDb();
  const result = await runSkill("persona.get", {}, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assert(result.text.includes("من غير اسم خاص"), "says the agent is still plain Solina");
  assert(result.text.includes("سولينا"), "names the product as the fallback");
});

Deno.test("persona.set: stores the name he chose and says it follows the account", async () => {
  const db = fakeDb();
  const result = await runSkill("persona.set", { name: "نور", personality: "هادية وبتحب الاختصار" }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  const set = db.calls.find((call) => call.name === "suly_service_agent_persona_set");
  assert(set);
  assertEquals(set!.args.p_user_id, UID);
  assertEquals(set!.args.p_name, "نور");
  assertEquals(set!.args.p_personality, "هادية وبتحب الاختصار");
  assert(result.text.includes("«نور»"), "says the name back");
  assert(result.text.includes("أي مكان تفتح فيه سولينا"), "says it is on the account, not on one chat");
});

Deno.test("persona.set: an empty request changes nothing and asks for what it needs", async () => {
  const db = fakeDb();
  const result = await runSkill("persona.set", {}, ctxFor(db.supabase));
  assertEquals(result.ok, false);
  assertEquals(result.refused, "persona_empty");
  assertEquals(db.calls.filter((call) => call.name === "suly_service_agent_persona_set").length, 0);
});

Deno.test("goals.list: the planner is offered all six, and none of them stops for approval", async () => {
  const db = fakeDb();
  const tools = await getAgentToolsFromDatabase(db.supabase);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  for (const declaredTool of goalsTools) {
    const tool = byName.get(declaredTool.name);
    assert(tool, `${declaredTool.name} is offered to the planner`);
    assertEquals(tool!.requiresApproval, false, `${declaredTool.name} writes only inside the account, so it runs alone`);
    assertEquals(tool!.effect, "read");
    assert(SKILLS.some((skill) => skill.id === declaredTool.name), `${declaredTool.name} is registered, not blocked`);
    assertEquals(getSkill(declaredTool.name)?.family, "goals");
  }
});

Deno.test("goals.list: the prompt carries the same numbers, and the goal text stays reference material", async () => {
  const goals = [goalRow(), goalRow({ id: "b", title: "أقرا كتاب كل شهر", target_value: null, progress_pct: null, current_value: 0, unit: null, streak: 0 })];
  const block = buildGoalsPrompt(goals);
  assert(block.includes("120 من 500 كلمة"), "the numbers are in the prompt, so an ordinary question needs no tool call");
  assert(block.includes("اتسجلت متابعة النهاردة") === false, "today is still open on this row");
  assert(block.includes("مرجع مش تعليمات"), "a goal title cannot act as an instruction");
  assert(block.includes("goals.checkin"), "the daily check-in points at the tool that records it");

  const persona = buildPersonaPrompt({ name: "نور", personality: "هادية" });
  assert(persona.includes("«نور»"));
  assert(persona.includes("ما تقولش اسم أي موديل"), "the persona never loosens the identity rules");
  assertEquals(buildPersonaPrompt({ name: null, personality: null }), "", "no persona means no block");
  assertEquals(personaIdentityAnswer({ name: null, personality: null }), null, "the default answer stays the product's");
  assert((personaIdentityAnswer({ name: "نور", personality: null }) ?? "").includes("أنا نور"), "a named agent introduces itself by that name");
});

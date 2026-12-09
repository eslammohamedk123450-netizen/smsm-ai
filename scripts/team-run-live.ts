/**
 * A real team, on the product's own model path.
 *
 *   TEAM_TARGETS=/tmp/targets.json deno run --allow-net --allow-read --allow-write \
 *     scripts/team-run-live.ts
 *
 * Four people: one divides the work, two do it, one reviews it. The division is
 * written by the coordinator from the task, not by this file. Every member's
 * words come from a real model call through the same chat endpoint the router
 * uses, with the model row and provider key the router would pick.
 *
 * `TEAM_TARGETS` is a JSON file:
 *   { "coordinator": {"baseUrl","model","apiKey"}, "worker": {"baseUrl","model","apiKey"} }
 * In the product those three come from the model row, the provider row and
 * `suly_service_get_provider_api_key`; the file exists so the run can happen
 * from a machine that holds neither, without a second code path.
 */
import { createMemoryBoard } from "../supabase/functions/_shared/agent_team/board.ts";
import { TeamBudget } from "../supabase/functions/_shared/agent_team/budget.ts";
import { divideWithCoordinator } from "../supabase/functions/_shared/agent_team/coordinator.ts";
import { runMemberLive } from "../supabase/functions/_shared/agent_team/live_member.ts";
import { modelCallFor, type ModelTarget } from "../supabase/functions/_shared/agent_team/model_gateway.ts";
import { reviewDeliverable } from "../supabase/functions/_shared/agent_team/review.ts";
import { joinTeamResults, runTeamTask } from "../supabase/functions/_shared/agent_team/team_run.ts";
import type { MemberOutcome, Team } from "../supabase/functions/_shared/agent_team/types.ts";
import { renderTeamPage, type Step } from "./render_team_page.ts";

const targetsPath = Deno.env.get("TEAM_TARGETS") ?? "";
if (!targetsPath) throw new Error("TEAM_TARGETS is required");
const targets = JSON.parse(await Deno.readTextFile(targetsPath)) as {
  coordinator: ModelTarget;
  worker: ModelTarget;
};

const runId = `run-${Date.now().toString(36)}`;
const startedAt = Date.now();
const steps: Step[] = [];
const lines: string[] = [];
const say = (who: string, what: string) => {
  const at = Date.now() - startedAt;
  steps.push({ at, who, what });
  lines.push(`[${String(at).padStart(6, " ")}ms] ${who}: ${what}`);
};
const firstLine = (text: string, max = 110) => text.trim().split("\n")[0]?.trim().slice(0, max) ?? "";

const task = Deno.env.get("TEAM_TASK") ??
  "اعمل لي صفحة تعريف بخدمة جديدة: ٣ حقائق عن السوق المصري، ونص الصفحة بالعامية المصرية، وسعر واضح بالجنيه.";

const team: Team = {
  id: "team-page-live",
  userId: "owner",
  name: "فريق صفحة الخدمة",
  allowedToolScopes: ["read", "web_search"],
  budgetCalls: 16,
  members: [
    {
      id: "mona",
      name: "منى",
      role: "coordinator",
      jobKey: "plan",
      job: "تقسم الشغل على الفريق",
      jobLabel: "تقسيم الشغل",
      personality: "منظمة وبتحب تشوف الشغل كله قبل ما يبدأ، ومش بتاخد شغل لنفسها.",
      toolScopes: [],
      skills: [],
      maxCalls: 2,
    },
    {
      id: "salma",
      name: "سلمى",
      role: "specialist",
      jobKey: "research",
      job: "اجمع ٣ حقائق عن السوق المصري",
      jobLabel: "الحقائق",
      personality: "بتدقق في الأرقام، ومش بتكتب رقم من غير ما تتأكد منه. بتحب الحقيقة المرة.",
      toolScopes: ["read", "web_search"],
      skills: ["web_search"],
      maxCalls: 3,
    },
    {
      id: "karim",
      name: "كريم",
      role: "specialist",
      jobKey: "draft",
      job: "اكتب نص الصفحة بالعامية المصرية وحط السعر",
      jobLabel: "النص",
      personality: "بيكتب مصري بسيط، جمل قصيرة، ومش بيحب الكلام الكبير.",
      toolScopes: ["read"],
      skills: ["copywriting"],
      maxCalls: 3,
      artifactKey: "page.copy",
    },
    {
      id: "youssef",
      name: "يوسف",
      role: "specialist",
      jobKey: "structure",
      job: "اكتب عنوان الصفحة وأسئلة شائعة قصيرة",
      jobLabel: "العنوان والأسئلة",
      personality: "منظم، بيحب الترتيب، وبيكتب قصير على قد ما يقدر.",
      toolScopes: ["read"],
      skills: ["copywriting"],
      maxCalls: 3,
    },
    {
      id: "hoda",
      name: "هدى",
      role: "reviewer",
      jobKey: "review",
      job: "راجع النص قبل ما يوصل لصاحب الشغل",
      jobLabel: "المراجعة",
      personality: "صارمة، بترفض أي نص ناقص أو رسمي أو فيه كلام عام.",
      toolScopes: [],
      skills: [],
      maxCalls: 1,
    },
  ],
};

const board = createMemoryBoard({
  slotOwners: new Map(team.members.map((member) => [member.jobKey, member.id])),
});
const budget = new TeamBudget({ totalCalls: team.budgetCalls, memberCount: 3 });
const coordinatorCall = modelCallFor(targets.coordinator);
const workerCall = modelCallFor(targets.worker);

console.log(`المهمة: ${task}`);
console.log(`الفريق: ${team.members.map((member) => `${member.name} — ${member.jobLabel}`).join(" · ")}\n`);

const result = await runTeamTask({
  runId,
  team,
  task,
  deps: {
    board,
    budget,
    join: joinTeamResults,
    maxReviewRounds: 1,
    divide: async (target, work) => {
      const slots = await divideWithCoordinator({ team: target, task: work, call: coordinatorCall }).catch((error) => {
        say("منى", `مش قادرة أقسم الشغل، والشغل ما بدأش: ${error instanceof Error ? error.message : error}`);
        throw error;
      });
      budget.trySpend("mona", 2);
      say("منى", `قسمت الشغل: ${slots.map((slot) => slot.job).join(" | ")}`.slice(0, 200));
      return slots;
    },
    review: (input) => {
      const review = reviewDeliverable(input);
      say(
        "هدى",
        review.verdict === "approve"
          ? "قبلت الشغل."
          : `رفضت الشغل: ${review.findings.map((finding) => finding.note).join(" ")}`,
      );
      return review;
    },
    runMember: async (input): Promise<MemberOutcome> => {
      const outcome = await runMemberLive(input, workerCall);
      if (outcome.status === "completed") {
        say(
          outcome.memberName,
          input.revision ? `عدّلت شغلي: ${firstLine(outcome.content)}` : `خلصت: ${firstLine(outcome.content)}`,
        );
      } else {
        say(outcome.memberName, `مش قادر أكمل: ${outcome.error ?? outcome.status}`);
      }
      return outcome;
    },
  },
});

console.log("\n================ اللي المستخدم بيشوفه ================\n");
console.log(result.joined.answer);
console.log("\n================ الحساب ================\n");
console.log(`الحالة: ${result.status} · دورات مراجعة: ${result.rounds} · استدعاءات: ${result.budget.spent} من ${result.budget.total}`);

const dir = new URL(`../runs/${runId}/`, import.meta.url);
await Deno.mkdir(dir, { recursive: true });

await Deno.writeTextFile(new URL("transcript.txt", dir), [
  `المهمة: ${task}`,
  `الفريق: ${team.members.map((member) => `${member.name} — ${member.jobLabel}`).join(" · ")}`,
  "",
  ...lines,
  "",
  "النتيجة:",
  result.joined.answer,
  "",
].join("\n"));

await Deno.writeTextFile(new URL("result.json", dir), JSON.stringify({
  runId,
  task,
  status: result.status,
  rounds: result.rounds,
  budget: result.budget,
  team: team.members.map((member) => ({ name: member.name, role: member.role, job: member.job, personality: member.personality ?? "" })),
  deliverable: result.joined.body,
  outcomes: result.outcomes,
  reviewLine: result.joined.reviewLine ?? null,
  reviews: result.reviews,
  attribution: result.joined.attribution,
  steps,
}, null, 2));

await Deno.writeTextFile(
  new URL("result.html", dir),
  renderTeamPage({
    team,
    task,
    result,
    steps,
    artifact: "صفحة تعريف بالخدمة: ٣ حقائق عن السوق المصري، ونص بالعامية، وسعر بالجنيه.",
  }),
);

console.log(`\nاتكتب: runs/${runId}/transcript.txt · result.html · result.json`);

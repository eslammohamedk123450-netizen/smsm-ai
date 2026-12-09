/**
 * One real run of a team on one task a person can give.
 *
 *   deno run --allow-write --allow-read scripts/team-run.ts
 *
 * Three people: a researcher, a writer, and a reviewer. The researcher and the
 * writer work at the same time, the writer's first draft is genuinely
 * incomplete, the reviewer refuses it with reasons, the writer fixes it, and
 * the person gets one finished page plus one line saying who did what.
 *
 * Writes runs/<id>/transcript.txt, result.json and result.html. The html is
 * what the person would see, so it carries no technical words at all.
 */
import { createMemoryBoard } from "../supabase/functions/_shared/agent_team/board.ts";
import { TeamBudget } from "../supabase/functions/_shared/agent_team/budget.ts";
import { joinTeamResults, runTeamTask } from "../supabase/functions/_shared/agent_team/team_run.ts";
import { reviewDeliverable } from "../supabase/functions/_shared/agent_team/review.ts";
import type { MemberOutcome, Team } from "../supabase/functions/_shared/agent_team/types.ts";
import { renderTeamPage } from "./render_team_page.ts";

const runId = `run-${Date.now().toString(36)}`;
const startedAt = Date.now();
const lines: string[] = [];
const steps: Array<{ at: number; who: string; what: string }> = [];

const say = (who: string, what: string) => {
  const at = Date.now() - startedAt;
  steps.push({ at, who, what });
  lines.push(`[${String(at).padStart(5, " ")}ms] ${who}: ${what}`);
};

const task = "اعمل لي صفحة تعريف بخدمة جديدة: ٣ حقائق عن السوق المصري، ونص الصفحة، وسعر واضح بالجنيه.";

const team: Team = {
  id: "team-page",
  userId: "owner",
  name: "فريق صفحة الخدمة",
  allowedToolScopes: ["read", "web_search"],
  budgetCalls: 12,
  members: [
    {
      id: "salma",
      name: "سلمى",
      role: "specialist",
      jobKey: "research",
      job: "اجمع ٣ حقائق عن السوق المصري للوكلاء",
      jobLabel: "الحقائق",
      personality: "بتدقق في الأرقام، ومش بتكتب رقم من غير مصدر. بتحب تقول الحقيقة المرة.",
      toolScopes: ["read", "web_search"],
      skills: ["web_search"],
      maxCalls: 3,
    },
    {
      id: "karim",
      name: "كريم",
      role: "specialist",
      jobKey: "draft",
      job: "اكتب نص صفحة التعريف بالعامية المصرية، وحط السعر",
      jobLabel: "النص",
      personality: "بيكتب مصري بسيط، جمل قصيرة، ومش بيحب الكلام الكبير.",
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
      personality: "صارمة. بترفض أي نص ناقص أو رسمي أو فيه كلام عام.",
      toolScopes: [],
      skills: [],
      maxCalls: 1,
    },
  ],
};

const board = createMemoryBoard({
  slotOwners: new Map(team.members.map((member) => [member.jobKey, member.id])),
});
const budget = new TeamBudget({ totalCalls: team.budgetCalls, memberCount: 2 });

console.log(`المهمة: ${task}\n`);
console.log(`الفريق: ${team.members.map((member) => `${member.name} — ${member.jobLabel}`).join(" · ")}\n`);

const facts = [
  "١. أغلب اللي بيبيعوا أدوات شغل في مصر بيبيعوا حاجة واحدة، ومحدش بيجمعهم في مكان واحد.",
  "٢. الطلب الأكبر على المحتوى والسوشيال ميديا، مش على الأدوات التقيلة.",
  "٣. الدفع بالدولار مشكلة حقيقية، والسعر بالجنيه بيزود الاشتراك.",
].join("\n");

const draftFirst = [
  "نحن نقدم لك خدمة متكاملة تجمع أدواتك في مكان واحد.",
  "بتكلمك مصري، وبتشتغل معاك خطوة بخطوة.",
].join("\n");

const draftSecond = [
  "كل أدواتك في مكان واحد، وبتكلمك مصري زي صاحبك.",
  "من غير ما تسيب الشات: تكتب، تجهز صورة، ترد على الناس.",
  "السعر: ٤٩٩ جنيه في الشهر، وبتدفع بالجنيه مش بالدولار.",
].join("\n");

const result = await runTeamTask({
  runId,
  team,
  task,
  deps: {
    board,
    budget,
    join: joinTeamResults,
    maxReviewRounds: 1,
    // Logged here so the transcript is in the order it happened.
    review: (input) => {
      const review = reviewDeliverable(input);
      say("هدى", review.verdict === "approve"
        ? "قبلت الشغل."
        : `رفضت الشغل: ${review.findings.map((finding) => finding.note).join(" ")}`);
      return review;
    },
    runMember: async ({ member, spendOneCall, revision }): Promise<MemberOutcome> => {
      const spend = spendOneCall();
      if (!spend.ok) {
        say(member.name, `مش قادر أكمل (${spend.reason})`);
        return {
          memberId: member.id,
          memberName: member.name,
          slotKey: member.jobKey,
          status: "failed",
          content: revision?.previous ?? "",
          calls: 0,
          error: spend.reason,
        };
      }

      await new Promise((done) => setTimeout(done, member.id === "salma" ? 90 : 140));

      if (member.id === "salma") {
        say(member.name, "خلصت الحقائق التلاتة.");
        return {
          memberId: member.id,
          memberName: member.name,
          slotKey: member.jobKey,
          status: "completed",
          content: facts,
          calls: 1,
        };
      }

      if (revision) {
        say(member.name, `عدّلت النص حسب ملاحظات ${revision.notes.length} من المراجعة.`);
        return {
          memberId: member.id,
          memberName: member.name,
          slotKey: member.jobKey,
          status: "completed",
          content: draftSecond,
          calls: 1,
          artifactKey: "page.copy",
        };
      }

      say(member.name, "كتبت مسودة أولى.");
      return {
        memberId: member.id,
        memberName: member.name,
        slotKey: member.jobKey,
        status: "completed",
        content: draftFirst,
        calls: 1,
        artifactKey: "page.copy",
      };
    },
  },
});

console.log("\n================ اللي المستخدم بيشوفه ================\n");
console.log(result.joined.answer);
console.log("\n================ الحساب ================\n");
console.log(`الحالة: ${result.status} · دورات مراجعة: ${result.rounds} · استدعاءات: ${result.budget.spent} من ${result.budget.total}`);

// ---- files a person can open -------------------------------------------------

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
  team: team.members.map((member) => ({ name: member.name, job: member.job, personality: member.personality ?? "" })),
  deliverable: result.joined.body,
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

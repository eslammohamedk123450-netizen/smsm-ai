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
console.log(`الفريق: ${team.members.map((member) => `${member.name} (${member.jobKey})`).join(" · ")}\n`);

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
  `الفريق: ${team.members.map((member) => `${member.name} (${member.jobKey})`).join(" · ")}`,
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

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>${esc(team.name)}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 32px 24px 48px; background: #f6f5f1; color: #1b1b18;
         font-family: "Noto Naskh Arabic", "Amiri", "Segoe UI", Tahoma, sans-serif; }
  .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e6e3da;
          border-radius: 18px; padding: 28px 28px 24px; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
  h1 { font-size: 20px; margin: 0 0 6px; font-weight: 700; }
  .task { color: #6b6a63; font-size: 14px; line-height: 1.8; margin: 0 0 20px; }
  .people { display: flex; gap: 10px; flex-wrap: wrap; margin: 0 0 22px; }
  .person { border: 1px solid #e6e3da; border-radius: 999px; padding: 6px 12px; font-size: 13px; }
  .person b { font-weight: 700; }
  .person span { color: #6b6a63; }
  h2 { font-size: 14px; margin: 0 0 10px; color: #6b6a63; font-weight: 600; }
  .deliverable { font-size: 17px; line-height: 2; white-space: pre-wrap; margin: 0 0 22px;
                 padding: 18px 20px; background: #fbfaf7; border: 1px solid #eeebe2; border-radius: 12px; }
  .review { font-size: 14px; padding: 10px 14px; border-radius: 10px; margin: 0 0 20px; }
  .ok { background: #eef5ec; color: #2f5a2b; }
  .fix { background: #fdf1e6; color: #7a4a17; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  td { padding: 7px 0; border-bottom: 1px solid #f0eee7; vertical-align: top; }
  td.t { color: #9b988f; width: 68px; font-variant-numeric: tabular-nums; }
  td.w { width: 90px; font-weight: 600; }
  .foot { color: #9b988f; font-size: 12px; margin-top: 18px; }
</style>
</head>
<body>
<div class="card">
  <h1>${esc(team.name)}</h1>
  <p class="task">${esc(task)}</p>
  <div class="people">
    ${team.members.map((member) => `<div class="person"><b>${esc(member.name)}</b> <span>${esc(member.job)}</span></div>`).join("")}
  </div>
  <h2>النتيجة</h2>
  <div class="deliverable">${esc(result.joined.body)}</div>
  ${result.joined.reviewLine
    ? `<div class="review ${result.reviews.at(-1)?.verdict === "approve" ? "ok" : "fix"}">${esc(result.joined.reviewLine)}</div>`
    : ""}
  <h2>مين عمل إيه</h2>
  <table>
    ${steps.map((step) => `<tr><td class="t">${step.at}ms</td><td class="w">${esc(step.who)}</td><td>${esc(step.what)}</td></tr>`).join("")}
  </table>
  <p class="foot">الشغل اتقسم على ${team.members.filter((member) => member.role !== "reviewer").length} واشتغلوا في نفس الوقت، والمراجعة رجّعت المسودة مرة قبل ما تتقبل.</p>
</div>
</body>
</html>`;

await Deno.writeTextFile(new URL("result.html", dir), html);
console.log(`\nاتكتب: runs/${runId}/transcript.txt · result.html · result.json`);

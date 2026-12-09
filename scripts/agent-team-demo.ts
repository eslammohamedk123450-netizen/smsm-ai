/**
 * End-to-end demo of the team mechanism, with no database and no model keys.
 *
 *   deno run --allow-none scripts/agent-team-demo.ts
 *
 * It runs one task through a two-agent team and prints, in order: the plan, the
 * live interleaving, the board, the single composed answer, and the budget.
 * The members here are stand-ins for the central Agent loop; the coordination
 * rules around them are the real ones from `_shared/agent_team`.
 */
import { createMemoryBoard } from "../supabase/functions/_shared/agent_team/board.ts";
import { TeamBudget } from "../supabase/functions/_shared/agent_team/budget.ts";
import { divideTeamWork, joinTeamResults, runTeamTask } from "../supabase/functions/_shared/agent_team/team_run.ts";
import type { MemberOutcome, Team } from "../supabase/functions/_shared/agent_team/types.ts";

const startedAt = Date.now();
const trace = (line: string) => {
  const at = String(Date.now() - startedAt).padStart(5, " ");
  console.log(`  ${at}ms  ${line}`);
};

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const team: Team = {
  id: "team-launch",
  userId: "demo-user",
  name: "فريق الإطلاق",
  allowedToolScopes: ["read", "web_search"],
  budgetCalls: 8,
  members: [
    {
      id: "member-researcher",
      name: "سلمى (باحثة)",
      role: "specialist",
      jobKey: "research",
      job: "اجمع ٣ حقائق عن السوق المصري للوكلاء",
      toolScopes: ["read", "web_search"],
      skills: ["web_search"],
      maxCalls: 3,
    },
    {
      id: "member-writer",
      name: "كريم (كاتب)",
      role: "specialist",
      jobKey: "draft",
      job: "اكتب مسودة نص الصفحة بالعامية المصرية",
      toolScopes: ["read"],
      skills: ["copywriting"],
      maxCalls: 3,
    },
  ],
};

const task = "جهز خطة إطلاق لصفحة المنتج";

const board = createMemoryBoard({
  slotOwners: new Map(team.members.map((member) => [member.jobKey, member.id])),
});
const budget = new TeamBudget({ totalCalls: team.budgetCalls, memberCount: team.members.length });

console.log("\n== الفريق ==");
for (const member of team.members) {
  console.log(`  ${member.name} → ${member.jobKey}: ${member.job}`);
}
console.log(`  ميزانية التشغيل: ${budget.total} استدعاء، حصة كل عضو ${budget.fairShare}`);

const slots = divideTeamWork(team, task);
console.log(`\n== التقسيم: مهمة واحدة اتقسمت ${slots.length} أجزاء، صاحب واحد لكل جزء ==`);
for (const slot of slots) console.log(`  ${slot.slotKey} ← ${slot.memberId}`);

console.log("\n== الشغل بالتوازي ==");

const result = await runTeamTask({
  runId: "run-demo-1",
  team,
  task,
  deps: {
    board,
    budget,
    join: joinTeamResults,
    runMember: async ({ member, slot, spendOneCall }): Promise<MemberOutcome> => {
      let calls = 0;
      for (let step = 1; step <= member.maxCalls; step += 1) {
        const spend = spendOneCall();
        if (!spend.ok) {
          trace(`${member.name}: وقف — ${spend.reason}`);
          break;
        }
        calls += 1;
        trace(`${member.name}: استدعاء ${step} على ${slot.slotKey} (باقي الفريق ${"remaining" in spend ? spend.remaining : 0})`);
        await sleep(40);
        if (step === 2) break; // the stand-in does its job in two calls
      }
      const content = calls === 0
        ? ""
        : member.id === "member-researcher"
          ? "١. المنافسون في مصر بيبيعوا أدوات منفصلة، مفيش وكيل واحد بيجمعهم.\n٢. أكتر طلب على المحتوى والسوشيال.\n٣. المستخدم المصري بيدفع بالدولار بصعوبة، السعر لازم يبقى بالجنيه."
          : "مسودة العنوان: «وكيلك الشخصي بيعمل كل حاجة… من غير ما تسيب شاتك».\nمسودة الفقرة الأولى: بنجمع أدواتك في مكان واحد، وبتكلمك مصري زي صاحبك.";
      return {
        memberId: member.id,
        memberName: member.name,
        slotKey: slot.slotKey,
        status: calls === 0 ? "failed" : "completed",
        content,
        calls,
        ...(member.id === "member-writer" ? { artifactKey: "page.copy" } : {}),
        ...(calls === 0 ? { error: "budget" } : {}),
      };
    },
  },
});

console.log("\n== اللوحة (اللي المستخدم بيشوفه) ==");
for (const row of result.rows) {
  const who = row.memberId ? team.members.find((member) => member.id === row.memberId)?.name ?? row.memberId : "المنسق";
  console.log(`  ${String(row.seq).padStart(2)}  ${row.kind.padEnd(8)} ${who.padEnd(18)} ${row.summary}`);
}

console.log("\n== النتيجة المجمعة (شغل واحد جاهز، مش رأي كل واحد) ==\n");
console.log(result.joined.answer.split("\n").map((line) => `  ${line}`).join("\n"));

console.log("\n== الحساب ==");
console.log(`  الحالة: ${result.status}`);
console.log(`  الاستدعاءات: ${result.budget.spent} من ${result.budget.total} (باقي ${result.budget.remaining})`);
for (const member of team.members) {
  console.log(`  ${member.name}: ${budget.spentBy(member.id)} استدعاء`);
}

if (result.status !== "completed") {
  console.error("\nDEMO FAILED: run did not complete cleanly");
  Deno.exit(1);
}
if (result.joined.attribution.length !== team.members.length) {
  console.error("\nDEMO FAILED: attribution is incomplete");
  Deno.exit(1);
}
console.log("\nOK: one job, divided in two, joined into one deliverable.");

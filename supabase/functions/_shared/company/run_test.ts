import { createMemoryBoard } from "../agent_team/board.ts";
import { joinTeamResults } from "../agent_team/team_run.ts";
import type { MemberRunInput } from "../agent_team/team_run.ts";
import type { MemberOutcome } from "../agent_team/types.ts";
import { buildCompany } from "./roster.ts";
import { runCompanyTask } from "./run.ts";
import type { CompanyRunDeps } from "./run.ts";

/**
 * One task end to end, with a scripted department instead of a model. These
 * tests prove the shape of a company task, not the quality of the prose: the
 * task lands on a department, the department's work comes back as one
 * deliverable, and the reviewer can hold it. A failure here is a failure of the
 * mechanism, which is the part that has to be true before any model is worth
 * paying for.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const company = buildCompany({ name: "سولي", field: "متجر ملابس" });
const cleanWork = "خطة الشهر: 3 منشورات في الأسبوع، أولها عن العرض الجديد، والقياس على عدد الرسائل.";

function depsFor(write: (input: MemberRunInput) => string | null, now = "2026-12-13T02:00:00.000Z"): CompanyRunDeps {
  return {
    board: createMemoryBoard(),
    runMember: async (input: MemberRunInput): Promise<MemberOutcome> => {
      const content = write(input);
      return {
        memberId: input.member.id,
        memberName: input.member.name,
        slotKey: input.slot.slotKey,
        status: content === null ? "failed" : "completed",
        content: content ?? "",
        calls: 1,
        artifactKey: `part:${input.slot.slotKey}`,
      };
    },
    join: joinTeamResults,
    now: () => now,
  };
}

Deno.test("a task lands on a department and comes back as one deliverable", async () => {
  const result = await runCompanyTask({
    company,
    objective: "اعمل خطة تسويق للشهر الجاي",
    userId: "user-1",
    deps: depsFor(() => cleanWork),
  });

  assert(result.status === "done", `expected done, got ${result.status}`);
  assert(result.route.departmentKeys[0] === "marketing", `wrong department: ${result.route.departmentKeys[0]}`);
  assert(result.work.length === 1, `expected one department's work, got ${result.work.length}`);
  assert(result.work[0].departmentName === "التسويق", "the work is not attributed to the department");
  assert(result.work[0].agentName === "سلمى", "the work does not name the agent");
  assert(result.answer.includes(cleanWork), "the deliverable is missing from the answer");
  assert(result.answer.includes(company.reviewer.name), "the answer does not say who reviewed it");
  assert(result.review?.verdict === "approve", "a clean deliverable was not approved");
});

Deno.test("the stages show routing, work, review and a close, in that order", async () => {
  const result = await runCompanyTask({
    company,
    objective: "اعمل خطة تسويق للشهر الجاي",
    userId: "user-1",
    deps: depsFor(() => cleanWork),
  });
  const kinds = result.stages.map((stage) => stage.kind);
  assert(kinds[0] === "routed", `first stage is ${kinds[0]}`);
  assert(kinds.includes("working"), "no work stage");
  assert(kinds.includes("review"), "no review stage");
  assert(kinds[kinds.length - 1] === "closed", `last stage is ${kinds[kinds.length - 1]}`);
  const routed = result.stages[0];
  assert(routed.label.includes("التسويق"), "the routed stage does not name the department");
  assert(
    !result.stages.some((stage) => stage.note === result.route.reason),
    "the routing reason is repeated in a stage, so he reads it twice",
  );
  for (const stage of result.stages) {
    assert(stage.at === "2026-12-13T02:00:00.000Z", "a stage has no clock");
  }
});

Deno.test("the reviewer holds work that is not finished, and he sees why", async () => {
  const result = await runCompanyTask({
    company,
    objective: "اعمل خطة تسويق للشهر الجاي",
    userId: "user-1",
    deps: depsFor(() => "خطة الشهر عن [اسم المنتج]."),
  });
  assert(result.status === "held", `expected held, got ${result.status}`);
  assert(result.review?.verdict === "revise", "held work has no refusal behind it");
  assert(result.answer.startsWith("الشغل مش هيتسلم كده."), `the hold does not say it is a hold: ${result.answer.slice(0, 40)}`);
  assert(result.answer.includes("[اسم المنتج]") || result.answer.includes("مكان فاضي"), "the hold does not show what is wrong");
  assert(result.caveat?.includes("موقوف"), "a held task carries no caveat");
});

Deno.test("a task nobody owns goes to the manager and spends nothing", async () => {
  let calls = 0;
  const deps = depsFor(() => {
    calls += 1;
    return cleanWork;
  });
  const result = await runCompanyTask({
    company,
    objective: "اعمل حاجة كويسة للشركة",
    userId: "user-1",
    deps,
  });
  assert(result.status === "triage", `expected triage, got ${result.status}`);
  assert(calls === 0, `a triaged task still ran ${calls} departments`);
  assert(result.work.length === 0, "a triaged task has work");
  assert(result.review === null, "a triaged task was reviewed");
  assert(result.budget.total === 0, "a triaged task reserved a budget");
  assert(result.answer.includes(company.manager.name), "the triage answer does not name the manager");
});

Deno.test("a department that fails is not reported as a finished job", async () => {
  const result = await runCompanyTask({
    company,
    objective: "اعمل خطة تسويق للشهر الجاي",
    userId: "user-1",
    deps: depsFor(() => null),
  });
  assert(result.status === "failed", `expected failed, got ${result.status}`);
  assert(result.work[0].status === "failed", "the department is not recorded as failed");
  assert(!result.answer.includes("مفيش حاجة توقفه"), "a failed run reported a clean review");
});

Deno.test("the answer names the people, never an internal slot key", async () => {
  const result = await runCompanyTask({
    company,
    objective: "اعمل خطة تسويق للشهر الجاي",
    userId: "user-1",
    deps: depsFor(() => cleanWork),
  });
  assert(result.status === "done", `expected done, got ${result.status}`);
  assert(!/dept:|slotKey|jobKey/.test(result.answer), "an internal name leaked into what he reads");
  assert(result.answer.includes("سلمى"), "the answer does not say who did the work");
  assert(result.answer.includes("التسويق"), "the answer does not name the department");
});

Deno.test("two departments come back as one text with both names in it", async () => {
  const result = await runCompanyTask({
    company,
    objective: "اعمل خطة تسويق وموقع جديد للمتجر",
    userId: "user-1",
    deps: depsFor((input) => (input.member.id === "dept:marketing"
      ? "خطة التسويق: 3 منشورات في الأسبوع."
      : "الموقع: صفحة عرض واحدة فيها المنتجات والسعر.")),
  });
  assert(result.work.length === 2, `expected two departments, got ${result.work.length}`);
  const names = result.work.map((work) => work.departmentName);
  assert(names.includes("التسويق") && names.includes("التطوير"), `wrong departments: ${names.join(",")}`);
  assert(result.answer.includes("خطة التسويق") && result.answer.includes("الموقع"), "the answer lost a department's part");
  assert(!/^===\s*$/m.test(result.answer), "the answer is sections, not one deliverable");
});

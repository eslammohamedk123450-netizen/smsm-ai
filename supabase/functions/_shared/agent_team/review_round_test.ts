import { createMemoryBoard } from "./board.ts";
import { TeamBudget } from "./budget.ts";
import { reviewDeliverable, reviewLine } from "./review.ts";
import { divideTeamWork, joinTeamResults, runTeamTask, TeamPlanError } from "./team_run.ts";
import type { MemberOutcome, Team, TeamMember } from "./types.ts";

/**
 * The reviewer is the part that decides whether the team produced something a
 * person would actually send. These tests use real drafts with real defects, so
 * a passing test means the gate caught something, not that it was told to.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function person(overrides: Partial<TeamMember> & { id: string; jobKey: string; role: TeamMember["role"] }): TeamMember {
  return {
    name: overrides.id,
    job: `job ${overrides.jobKey}`,
    personality: "شخصية",
    toolScopes: ["read"],
    skills: [],
    maxCalls: 3,
    ...overrides,
  };
}

function team(overrides: Partial<Team> = {}): Team {
  return {
    id: "team-1",
    userId: "user-1",
    name: "فريق",
    allowedToolScopes: ["read", "web_search"],
    budgetCalls: 12,
    members: [
      person({ id: "salma", jobKey: "research", role: "specialist", job: "اجمع الحقائق" }),
      person({ id: "karim", jobKey: "draft", role: "specialist", job: "اكتب النص" }),
      person({ id: "hoda", jobKey: "review", role: "reviewer", job: "راجع النص", toolScopes: [] }),
    ],
    ...overrides,
  };
}

const task = "اكتب نص صفحة: ٣ حقائق وسعر بالجنيه";

const badDraft = [
  "نحن نقدم لك خدمة متكاملة تجمع أدواتك في مكان واحد.",
  "بتكلمك مصري.",
].join("\n");

const goodDraft = [
  "كل أدواتك في مكان واحد، وبتكلمك مصري زي صاحبك.",
  "السعر: ٤٩٩ جنيه في الشهر.",
].join("\n");

const facts = "١. حقيقة أولى\n٢. حقيقة تانية\n٣. حقيقة تالتة";

function runner(input: { onMember?: (memberId: string, revision: boolean) => void } = {}) {
  return async ({ member, revision }: { member: TeamMember; revision?: { notes: string[] } }): Promise<MemberOutcome> => {
    input.onMember?.(member.id, Boolean(revision));
    const content = member.id === "salma" ? facts : (revision ? goodDraft : badDraft);
    return {
      memberId: member.id,
      memberName: member.name,
      slotKey: member.jobKey,
      status: "completed",
      content,
      calls: 1,
      ...(member.id === "karim" ? { artifactKey: "page.copy" } : {}),
    };
  };
}

Deno.test("a real defect is refused, one revision fixes it, and the person reads the reviewer's line", async () => {
  const board = createMemoryBoard();
  const result = await runTeamTask({
    runId: "run-review",
    team: team(),
    task,
    deps: {
      board,
      budget: new TeamBudget({ totalCalls: 12, memberCount: 2 }),
      join: joinTeamResults,
      runMember: runner(),
    },
  });

  assert(result.reviews.length === 2, `expected two reviews, got ${result.reviews.length}`);
  assert(result.reviews[0].verdict === "revise", "the first draft must be refused");
  assert(result.reviews[0].findings.some((finding) => finding.code === "missing_price"), "the missing price must be found");
  assert(result.reviews[0].findings.some((finding) => finding.code === "formal_register"), "formal Arabic must be found");
  assert(result.reviews.at(-1)?.verdict === "approve", "the revision must be approved");
  assert(result.rounds === 1, `expected one revision round, got ${result.rounds}`);
  assert(result.status === "completed", `expected completed, got ${result.status}`);
  assert(result.joined.answer.includes("المراجعة: مقبول"), "the person must see the reviewer's verdict");
  assert(result.joined.body.includes("٤٩٩ جنيه"), "the person must get the fixed draft");
});

Deno.test("the reviewer does not own a part of the work it reviews", () => {
  const slots = divideTeamWork(team(), task);
  assert(slots.length === 2, `expected two parts, got ${slots.length}`);
  assert(!slots.some((slot) => slot.memberId === "hoda"), "the reviewer must not be given a part");

  let thrown: Error | null = null;
  try {
    divideTeamWork(team({
      members: [person({ id: "hoda", jobKey: "review", role: "reviewer", toolScopes: [] })],
    }), task);
  } catch (error) {
    thrown = error as Error;
  }
  assert(thrown instanceof TeamPlanError, "a team of reviewers with nobody doing the work must be refused");
});

Deno.test("only the member who wrote the refused part revises", async () => {
  const seen: Array<{ member: string; revision: boolean }> = [];
  await runTeamTask({
    runId: "run-scope",
    team: team(),
    task,
    deps: {
      board: createMemoryBoard(),
      budget: new TeamBudget({ totalCalls: 12, memberCount: 2 }),
      join: joinTeamResults,
      runMember: runner({ onMember: (member, revision) => seen.push({ member, revision }) }),
    },
  });

  const revisions = seen.filter((entry) => entry.revision);
  assert(revisions.length === 1 && revisions[0].member === "karim",
    `only the writer should revise, saw ${JSON.stringify(revisions)}`);
  const researchRuns = seen.filter((entry) => entry.member === "salma");
  assert(researchRuns.length === 1, "the researcher must not re-run because the copy was refused");
});

Deno.test("work the reviewer still refuses is not reported as finished", async () => {
  const result = await runTeamTask({
    runId: "run-refused",
    team: team(),
    task,
    deps: {
      board: createMemoryBoard(),
      budget: new TeamBudget({ totalCalls: 12, memberCount: 2 }),
      join: joinTeamResults,
      runMember: async ({ member }) => ({
        memberId: member.id,
        memberName: member.name,
        slotKey: member.jobKey,
        status: "completed",
        content: member.id === "salma" ? facts : badDraft,
        calls: 1,
        ...(member.id === "karim" ? { artifactKey: "page.copy" } : {}),
      }),
      maxReviewRounds: 1,
    },
  });

  assert(result.status === "partial", `a refused deliverable must not be "completed", got ${result.status}`);
  assert(result.reviews.at(-1)?.verdict === "revise", "the last review must still be a refusal");
  assert(result.joined.answer.includes("محتاج تعديل"), "the person must be told it is not ready");
});

Deno.test("revision passes are bounded", async () => {
  let rounds = 0;
  const result = await runTeamTask({
    runId: "run-bounded",
    team: team(),
    task,
    deps: {
      board: createMemoryBoard(),
      budget: new TeamBudget({ totalCalls: 20, memberCount: 2 }),
      join: joinTeamResults,
      runMember: async ({ member, revision }) => {
        if (member.id === "karim" && revision) rounds += 1;
        return {
          memberId: member.id,
          memberName: member.name,
          slotKey: member.jobKey,
          status: "completed",
          content: member.id === "salma" ? facts : badDraft,
          calls: 1,
          ...(member.id === "karim" ? { artifactKey: "page.copy" } : {}),
        };
      },
      maxReviewRounds: 2,
    },
  });

  assert(rounds === 2, `expected exactly two revision passes, got ${rounds}`);
  assert(result.reviews.length === 3, `expected three reviews, got ${result.reviews.length}`);
});

Deno.test("the checks catch what a person would catch", () => {
  const cases: Array<{ body: string; code: string; why: string }> = [
    { body: "نص من غير سعر", code: "missing_price", why: "price asked for and absent" },
    { body: "السعر: ٤٩٩ جنيه. بالإضافة إلى ذلك بنقدم كتير.", code: "formal_register", why: "formal Arabic" },
    { body: "السعر: ٤٩٩ جنيه. بيشتغل بـ Gemini.", code: "provider_name", why: "a provider name in person-facing text" },
    { body: "السعر: ٤٩٩ جنيه. TODO", code: "placeholder", why: "a placeholder left in" },
    { body: "السعر: ٤٩٩ جنيه. ١. نقطة واحدة", code: "missing_facts", why: "fewer items than asked" },
  ];

  for (const item of cases) {
    const review = reviewDeliverable({
      task,
      joined: { title: task, body: item.body, answer: item.body, attribution: [], caveat: null },
    });
    assert(
      review.findings.some((finding) => finding.code === item.code),
      `expected ${item.code} (${item.why}), got ${JSON.stringify(review.findings)}`,
    );
    assert(review.verdict === "revise", `${item.code} must block approval`);
  }

  const clean = reviewDeliverable({
    task,
    joined: {
      title: task,
      body: "١. حقيقة\n٢. حقيقة\n٣. حقيقة\nالسعر: ٤٩٩ جنيه في الشهر.",
      answer: "",
      attribution: [],
      caveat: null,
    },
  });
  assert(clean.verdict === "approve", `a clean draft must pass, got ${JSON.stringify(clean.findings)}`);
  assert(reviewLine(clean) === "المراجعة: مقبول.", "the approval line must be one short sentence");
});

Deno.test("a team with no reviewer still finishes, and says nothing it did not check", async () => {
  const result = await runTeamTask({
    runId: "run-noreview",
    team: team({ members: [
      person({ id: "salma", jobKey: "research", role: "specialist" }),
      person({ id: "karim", jobKey: "draft", role: "specialist" }),
    ] }),
    task,
    deps: {
      board: createMemoryBoard(),
      budget: new TeamBudget({ totalCalls: 12, memberCount: 2 }),
      join: joinTeamResults,
      runMember: runner(),
    },
  });

  assert(result.reviews.length === 0, "no reviewer, no review");
  assert(result.joined.reviewLine === undefined, "nothing may claim a review that did not happen");
  assert(result.status === "completed", "the run itself can still complete");
});

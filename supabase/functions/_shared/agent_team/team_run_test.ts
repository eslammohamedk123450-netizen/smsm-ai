import { createMemoryBoard, TeamScopeError } from "./board.ts";
import { TeamBudget, getTeamReservationCallCount } from "./budget.ts";
import {
  assertTeamSize,
  detectConflicts,
  divideTeamWork,
  joinTeamResults,
  MAX_TEAM_MEMBERS,
  runTeamTask,
  TeamPlanError,
  validateDivision,
} from "./team_run.ts";
import type { MemberOutcome, Team, TeamMember } from "./types.ts";

/**
 * These tests prove the coordination rules, not the model. Every member runner
 * here is a deterministic stand-in, so a failure is a failure of the mechanism.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function member(overrides: Partial<TeamMember> & { id: string; jobKey: string }): TeamMember {
  return {
    name: overrides.id,
    role: "specialist",
    job: `job ${overrides.jobKey}`,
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
    name: "فريق الإطلاق",
    allowedToolScopes: ["read", "web_search"],
    budgetCalls: 8,
    members: [
      member({ id: "researcher", jobKey: "research", job: "اجمع ٣ حقائق" }),
      member({ id: "writer", jobKey: "draft", job: "اكتب المسودة" }),
    ],
    ...overrides,
  };
}

/** A member that spends a call, thinks, and returns its own content. */
function scriptedMember(input: {
  onStart?: (memberId: string) => void | Promise<void>;
  calls?: number;
  artifactKey?: string;
} = {}) {
  return async ({ member: current, spendOneCall }: {
    member: TeamMember;
    spendOneCall: () => { ok: boolean };
  }): Promise<MemberOutcome> => {
    await input.onStart?.(current.id);
    const wanted = input.calls ?? 1;
    let calls = 0;
    for (let index = 0; index < wanted; index += 1) {
      const spend = spendOneCall();
      if (!spend.ok) break;
      calls += 1;
    }
    const content = calls === 0 ? "" : `${current.name} عمل شغله (${calls} استدعاء)`;
    return {
      memberId: current.id,
      memberName: current.name,
      slotKey: current.jobKey,
      status: calls === wanted ? "completed" : (calls > 0 ? "partial" : "failed"),
      content,
      calls,
      ...(input.artifactKey ? { artifactKey: input.artifactKey } : {}),
      ...(calls === 0 ? { error: "budget" } : {}),
    };
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

Deno.test("two members with different parts work at the same time and both land on the board", async () => {
  const board = createMemoryBoard({
    slotOwners: new Map([["research", "researcher"], ["draft", "writer"]]),
  });
  const bothStarted = deferred();
  let started = 0;
  let active = 0;
  let peak = 0;
  const seenStarted: number[] = [];

  const result = await runTeamTask({
    runId: "run-1",
    team: team(),
    task: "جهز خطة إطلاق للصفحة",
    deps: {
      board,
      budget: new TeamBudget({ totalCalls: 8, memberCount: 2 }),
      join: joinTeamResults,
      runMember: scriptedMember({
        onStart: async (memberId) => {
          started += 1;
          active += 1;
          peak = Math.max(peak, active);
          if (started === 2) bothStarted.resolve();
          // A sequential run never reaches 2 here: the first member would wait
          // for a partner that has not started, and the guard below fails.
          await Promise.race([bothStarted.promise, new Promise((done) => setTimeout(done, 300))]);
          seenStarted.push(started);
          active -= 1;
          void memberId;
        },
      }),
    },
  });

  assert(peak === 2, `expected two members in flight at once, peak was ${peak}`);
  assert(seenStarted.length === 2 && seenStarted.every((value) => value === 2), "members did not overlap");
  assert(result.status === "completed", `run should be completed, got ${result.status}`);

  const claims = result.rows.filter((row) => row.kind === "claim");
  const results = result.rows.filter((row) => row.kind === "result" && row.slotKey !== null);
  assert(claims.length === 2, `expected two claims, got ${claims.length}`);
  assert(results.length === 2, `expected two member results, got ${results.length}`);
  assert(
    results.map((row) => row.memberId).sort().join(",") === "researcher,writer",
    "each result must name the member that produced it",
  );

  // Attribution reaches the user, one line per contributor.
  assert(result.joined.attribution.length === 2, "attribution must cover both members");
  assert(result.joined.answer.includes("researcher") && result.joined.answer.includes("writer"), "answer must name both");
});

Deno.test("two members owning the same part never start: the division fails before a single call is spent", async () => {
  const board = createMemoryBoard();
  const budget = new TeamBudget({ totalCalls: 8, memberCount: 2 });
  const duplicate = team({
    members: [
      member({ id: "researcher", jobKey: "research" }),
      member({ id: "analyst", jobKey: "research" }),
    ],
  });

  let thrown: Error | null = null;
  try {
    await runTeamTask({
      runId: "run-dup",
      team: duplicate,
      task: "اعمل البحث",
      deps: { board, budget, join: joinTeamResults, runMember: scriptedMember() },
    });
  } catch (error) {
    thrown = error as Error;
  }

  assert(thrown instanceof TeamPlanError, `expected TeamPlanError, got ${String(thrown)}`);
  assert(budget.spentCalls === 0, `nothing may be spent on a rejected plan, spent ${budget.spentCalls}`);
  const rows = await board.rows({ runId: "run-dup", userId: "user-1" }).catch(() => []);
  assert(rows.length === 0, "a rejected plan must not open a run");
});

Deno.test("team size is enforced in one place", () => {
  assertTeamSize(1);
  assertTeamSize(MAX_TEAM_MEMBERS);

  let thrown: Error | null = null;
  try {
    assertTeamSize(MAX_TEAM_MEMBERS + 1);
  } catch (error) {
    thrown = error as Error;
  }
  assert(thrown instanceof TeamPlanError, "one member over the limit must be refused");

  // A plan limit later is a smaller number through the same door, not a rewrite.
  let lowered: Error | null = null;
  try {
    assertTeamSize(3, 2);
  } catch (error) {
    lowered = error as Error;
  }
  assert(lowered instanceof TeamPlanError, "a lower limit must be enforced by the same function");

  const oversized = team({
    members: Array.from({ length: MAX_TEAM_MEMBERS + 1 }, (_, index) =>
      member({ id: `m${index}`, jobKey: `job${index}` })),
  });
  let planError: Error | null = null;
  try {
    divideTeamWork(oversized, "أي مهمة");
  } catch (error) {
    planError = error as Error;
  }
  assert(planError instanceof TeamPlanError, "division must refuse an oversized team");
});

Deno.test("every member gets exactly one part, and a division that skips one is refused", () => {
  const slots = divideTeamWork(team(), "جهز خطة");
  assert(slots.length === 2, `expected two parts, got ${slots.length}`);
  assert(slots.map((slot) => slot.memberId).sort().join(",") === "researcher,writer", "each member needs a part");

  let thrown: Error | null = null;
  try {
    validateDivision(team(), [slots[0]]);
  } catch (error) {
    thrown = error as Error;
  }
  assert(thrown instanceof TeamPlanError, "a member with no part must be refused");
});

Deno.test("a slot is claimed exactly once at a time, and only by the member that owns it", async () => {
  const board = createMemoryBoard({ slotOwners: new Map([["research", "researcher"]]) });
  await board.openRun({ runId: "run-2", userId: "user-1", teamId: "team-1", task: "t", budgetCalls: 4 });

  const first = await board.claim({ runId: "run-2", userId: "user-1", teamId: "team-1", slotKey: "research", memberId: "researcher" });
  assert(first.claimed, "the owner's first claim must succeed");

  const second = await board.claim({ runId: "run-2", userId: "user-1", teamId: "team-1", slotKey: "research", memberId: "writer" });
  assert(!second.claimed && second.reason === "out_of_scope", `wrong member must be out_of_scope, got ${JSON.stringify(second)}`);

  const reentrant = await board.claim({ runId: "run-2", userId: "user-1", teamId: "team-1", slotKey: "research", memberId: "researcher" });
  assert(reentrant.claimed, "the holder asking again keeps its own claim");

  const other = createMemoryBoard();
  await other.openRun({ runId: "run-3", userId: "user-1", teamId: "team-1", task: "t", budgetCalls: 4 });
  const ownerClaim = await other.claim({ runId: "run-3", userId: "user-1", teamId: "team-1", slotKey: "shared", memberId: "researcher" });
  assert(ownerClaim.claimed, "unowned slot is claimable");
  const taken = await other.claim({ runId: "run-3", userId: "user-1", teamId: "team-1", slotKey: "shared", memberId: "writer" });
  assert(!taken.claimed && taken.reason === "taken", `a live claim must refuse a second owner, got ${JSON.stringify(taken)}`);
});

Deno.test("a dead member's claim is reclaimed after its lease expires, not before", async () => {
  let clock = 1_000_000;
  const board = createMemoryBoard({ now: () => clock });
  await board.openRun({ runId: "run-lease", userId: "user-1", teamId: "team-1", task: "t", budgetCalls: 4 });
  const first = await board.claim({
    runId: "run-lease", userId: "user-1", teamId: "team-1", slotKey: "research", memberId: "researcher", leaseSeconds: 30,
  });
  assert(first.claimed, "first claim must succeed");

  clock += 10_000;
  const tooEarly = await board.claim({ runId: "run-lease", userId: "user-1", teamId: "team-1", slotKey: "research", memberId: "writer" });
  assert(!tooEarly.claimed && tooEarly.reason === "taken", "a live lease must not be stolen");

  clock += 25_000;
  const recovered = await board.claim({ runId: "run-lease", userId: "user-1", teamId: "team-1", slotKey: "research", memberId: "writer" });
  assert(recovered.claimed, "an expired lease must be reclaimable or one crash stalls the team");
});

Deno.test("one member cannot eat the team budget", () => {
  const budget = new TeamBudget({ totalCalls: 10, memberCount: 2 });
  assert(budget.fairShare === 5, `fair share should be 5, got ${budget.fairShare}`);
  let granted = 0;
  for (let index = 0; index < 10; index += 1) {
    if (budget.trySpend("researcher", 20).ok) granted += 1;
  }
  assert(granted === 5, `a member must stop at its fair share, granted ${granted}`);
  assert(budget.trySpend("researcher", 20).ok === false, "further calls must be refused");
  assert(budget.trySpend("writer", 20).ok, "the other member must still have its share");
});

Deno.test("running out mid-task stops new calls, keeps what was done, and says what is missing", async () => {
  const board = createMemoryBoard();
  const budget = new TeamBudget({ totalCalls: 1, memberCount: 2 });

  const result = await runTeamTask({
    runId: "run-broke",
    team: team(),
    task: "جهز خطة إطلاق",
    deps: {
      board,
      budget,
      join: joinTeamResults,
      runMember: async ({ member: current, spendOneCall }) => {
        const calls: number[] = [];
        for (let index = 0; index < 3; index += 1) {
          const spend = spendOneCall();
          if (!spend.ok) break;
          calls.push(index);
        }
        return {
          memberId: current.id,
          memberName: current.name,
          slotKey: current.jobKey,
          status: calls.length === 3 ? "completed" : (calls.length > 0 ? "partial" : "failed"),
          content: calls.length ? `${current.name}: ${calls.length} نتيجة` : "",
          calls: calls.length,
          ...(calls.length === 0 ? { error: "budget" } : {}),
        };
      },
    },
  });

  assert(budget.spentCalls === 1, `team may not exceed its ceiling, spent ${budget.spentCalls}`);
  assert(result.status === "partial", `run must be partial, got ${result.status}`);
  assert(result.joined.caveat !== null, "the user must be told what did not finish");
  assert(result.joined.caveat?.includes("ناقص") === true, "caveat must name the unfinished work");
  const answered = result.outcomes.filter((outcome) => outcome.content.trim().length > 0);
  assert(answered.length === 1, "the one member that could afford a call keeps its work");
});

Deno.test("one user's board is not readable by another user", async () => {
  const board = createMemoryBoard();
  await board.openRun({ runId: "run-iso", userId: "user-1", teamId: "team-1", task: "t", budgetCalls: 4 });

  let thrown: Error | null = null;
  try {
    await board.rows({ runId: "run-iso", userId: "user-2" });
  } catch (error) {
    thrown = error as Error;
  }
  assert(thrown instanceof TeamScopeError, `expected TeamScopeError, got ${String(thrown)}`);
});

Deno.test("a team cannot hand a member a tool the team does not have", () => {
  const overreach = team({
    allowedToolScopes: ["read"],
    members: [member({ id: "researcher", jobKey: "research", toolScopes: ["read", "write"] })],
  });
  let thrown: Error | null = null;
  try {
    divideTeamWork(overreach, "أي مهمة");
  } catch (error) {
    thrown = error as Error;
  }
  assert(thrown instanceof TeamPlanError, `expected TeamPlanError, got ${String(thrown)}`);
});

Deno.test("two members writing the same artifact with different content is a conflict, not a merge", async () => {
  const board = createMemoryBoard();
  const result = await runTeamTask({
    runId: "run-conflict",
    team: team(),
    task: "اكتب عنوان الصفحة",
    deps: {
      board,
      budget: new TeamBudget({ totalCalls: 8, memberCount: 2 }),
      join: joinTeamResults,
      runMember: async ({ member: current }) => ({
        memberId: current.id,
        memberName: current.name,
        slotKey: current.jobKey,
        status: "completed",
        content: current.id === "researcher" ? "عنوان مقترح: سولي" : "عنوان مقترح: سمسم",
        calls: 1,
        artifactKey: "page.title",
      }),
    },
  });

  assert(result.conflicts.length === 1, `expected one conflict, got ${result.conflicts.length}`);
  assert(result.status === "partial", `a conflict must not be reported as a clean completion, got ${result.status}`);
  const conflictRows = result.rows.filter((row) => row.kind === "conflict");
  assert(conflictRows.length === 1, "the conflict must be visible on the board");
  assert(result.joined.caveat?.includes("تعارض") === true, "the user must hear about the conflict");

  // Same artifact, same content is not a conflict.
  assert(detectConflicts([
    { memberId: "a", memberName: "a", slotKey: "x", status: "completed", content: "same", calls: 1, artifactKey: "k" },
    { memberId: "b", memberName: "b", slotKey: "y", status: "completed", content: "same", calls: 1, artifactKey: "k" },
  ]).length === 0, "identical content is not a conflict");
});

Deno.test("the team returns one joined deliverable, not one section per member", async () => {
  const board = createMemoryBoard();
  const result = await runTeamTask({
    runId: "run-join",
    team: team(),
    task: "جهز خطة إطلاق لصفحة المنتج",
    deps: {
      board,
      budget: new TeamBudget({ totalCalls: 8, memberCount: 2 }),
      join: joinTeamResults,
      runMember: async ({ member: current }) => ({
        memberId: current.id,
        memberName: current.name,
        slotKey: current.jobKey,
        status: "completed",
        content: current.id === "researcher"
          ? "السوق المصري بيدفع بالجنيه، والطلب على المحتوى أعلى حاجة."
          : "وكيلك الشخصي بيعمل كل حاجة من غير ما تسيب شاتك.",
        calls: 1,
      }),
    },
  });

  assert(result.joined.body.includes("السوق المصري"), "the joined body must carry the research");
  assert(result.joined.body.includes("وكيلك الشخصي"), "the joined body must carry the copy");
  assert(!result.joined.body.includes("researcher") && !result.joined.body.includes("writer"),
    "the deliverable must not carry per-member headings");
  assert(result.joined.answer.split("شارك فيه").length === 2, "provenance is one footer line, not a section each");
  assert(result.joined.attribution.length === 2, "the footer still names both contributors");
});

Deno.test("only the coordinator speaks: one joined answer, members never write to the user", async () => {
  const board = createMemoryBoard();
  let joinCalls = 0;
  const result = await runTeamTask({
    runId: "run-speaker",
    team: team(),
    task: "جهز خطة",
    deps: {
      board,
      budget: new TeamBudget({ totalCalls: 8, memberCount: 2 }),
      join: (input) => {
        joinCalls += 1;
        return joinTeamResults(input);
      },
      runMember: scriptedMember(),
    },
  });

  assert(joinCalls === 1, `join must run exactly once, ran ${joinCalls}`);
  const userFacing = result.rows.filter((row) => row.kind === "result" && row.memberId === null);
  assert(userFacing.length === 1, `exactly one user-facing result row, got ${userFacing.length}`);
  assert(typeof userFacing[0].payload.answer === "string", "the run result must carry the joined answer");
});

Deno.test("the reservation covers every member's capped share plus one join call", () => {
  const reservation = getTeamReservationCallCount(team({ budgetCalls: 8 }));
  // two members, fair share 4, each capped at 3 -> 6 member calls + 1 join
  assert(reservation === 7, `expected 7 reserved calls, got ${reservation}`);
  const tight = getTeamReservationCallCount(team({ budgetCalls: 3 }));
  assert(tight === 3, `ceiling must bound the reservation, got ${tight}`);
});

Deno.test("the footer names people, never an internal slot key", async () => {
  const board = createMemoryBoard();
  const result = await runTeamTask({
    runId: "run-footer",
    team: team({
      members: [
        member({ id: "salma", name: "سلمى", jobKey: "dept:marketing", job: "خطة التسويق" }),
        member({ id: "omar", name: "عمر", jobKey: "dept:copy", job: "اكتب النسخة" }),
      ],
    }),
    task: "جهز خطة إطلاق",
    deps: {
      board,
      budget: new TeamBudget({ totalCalls: 8, memberCount: 2 }),
      join: joinTeamResults,
      runMember: async ({ member: current }) => ({
        memberId: current.id,
        memberName: current.name,
        slotKey: current.jobKey,
        status: "completed",
        content: `${current.name} خلص شغله.`,
        calls: 1,
      }),
    },
  });

  assert(result.joined.answer.includes("سلمى") && result.joined.answer.includes("عمر"),
    "the footer must name both people");
  assert(!result.joined.answer.includes("dept:"),
    "the footer must not carry an internal slot key in front of the user");
  assert(!result.joined.answer.includes("→"),
    "the footer must not print the slot arrow");
  assert(result.joined.attribution.some((item) => item.slotKey === "dept:marketing"),
    "the structured attribution still carries the slot key for the board");
});

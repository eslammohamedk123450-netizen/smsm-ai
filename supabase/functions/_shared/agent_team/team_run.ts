import type { TeamBoard } from "./board.ts";
import { TeamBudget, getTeamReservationCallCount, type SpendOutcome } from "./budget.ts";
import { reviewDeliverable, reviewLine } from "./review.ts";
import type {
  Conflict,
  JoinedResult,
  MemberOutcome,
  ReviewResult,
  Slot,
  Team,
  TeamMember,
  TeamRunResult,
  TeamRunStatus,
} from "./types.ts";

/** A team that cannot be planned must fail before anyone spends a call. */
export class TeamPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TeamPlanError";
  }
}

/**
 * The one place the team size is enforced.
 *
 * Plans will eventually carry a smaller number; until then this constant is
 * generous and plan gating stays off. A plan limit later is a different value
 * passed in here, not a rewrite: every path that builds a team goes through
 * `assertTeamSize`.
 */
export const MAX_TEAM_MEMBERS = 8;

export function assertTeamSize(memberCount: number, limit: number = MAX_TEAM_MEMBERS): void {
  if (memberCount < 1) throw new TeamPlanError("a team needs at least one member");
  if (memberCount > limit) {
    throw new TeamPlanError(`a team may not have more than ${limit} members (asked for ${memberCount})`);
  }
}

export type JoinInput = {
  team: Team;
  task: string;
  outcomes: MemberOutcome[];
  conflicts: Conflict[];
  budget: { total: number; spent: number; remaining: number };
};

export type ReviewStepInput = {
  team: Team;
  task: string;
  joined: JoinedResult;
  round: number;
  /** Members whose part never arrived, by name. */
  incomplete?: string[];
};

export type MemberRunInput = {
  team: Team;
  member: TeamMember;
  slot: Slot;
  task: string;
  /** Set on a revision pass: what the reviewer refused and what it said. */
  revision?: { notes: string[]; previous: string };
  /**
   * The member's only way to spend. Call it before every model call; a refusal
   * means the call must not happen.
   */
  spendOneCall(): SpendOutcome;
};

export type TeamRunDeps = {
  board: TeamBoard;
  budget: TeamBudget;
  /**
   * The division step. Defaults to the deterministic split below; a planner
   * model can replace it as long as its output passes `validateDivision`.
   */
  divide?(team: Team, task: string): Slot[] | Promise<Slot[]>;
  /** Runs one member's part through the central Agent loop. */
  runMember(input: MemberRunInput): Promise<MemberOutcome>;
  /** The join step, and the only speaker. One deliverable, not one section per member. */
  join(input: JoinInput): JoinedResult | Promise<JoinedResult>;
  /** The reviewer's read of the joined job. Defaults to the real checks. */
  review?(input: ReviewStepInput): ReviewResult | Promise<ReviewResult>;
  /** How many revision passes the reviewer may ask for. Bounded on purpose. */
  maxReviewRounds?: number;
};

/**
 * Division: turn one team and one task into one part per member.
 *
 * Everything that would make two agents do the same job is caught here, before
 * any call is spent: too many members, two members owning the same job key, a
 * member with no job, a member asking for a tool the team does not have.
 *
 * The deterministic split assigns each member the part that matches its job.
 * A planner model will replace the *content* of the parts, not the rules: its
 * output still has to pass `validateDivision`.
 */
export function divideTeamWork(team: Team, task: string, limit: number = MAX_TEAM_MEMBERS): Slot[] {
  assertTeamSize(team.members.length, limit);
  if (!task.trim()) throw new TeamPlanError("a team run needs a task");

  // The reviewer reads the finished job; it does not own a part of it, or it
  // would be checking its own work.
  const workers = team.members.filter((member) => member.role !== "reviewer" && member.role !== "coordinator");
  if (!workers.length) throw new TeamPlanError("a team needs at least one member doing the work");

  const slots = workers.map((member) => ({
    slotKey: member.jobKey.trim(),
    memberId: member.id,
    job: member.job,
    brief: buildMemberBrief(team, task, member),
  }));

  validateDivision(team, slots);
  return slots;
}

/**
 * The rules any division must satisfy, whoever wrote it: every active member
 * gets exactly one part, no two parts share a key, and every part is inside the
 * team's tool scope. Coverage matters as much as uniqueness — a member with no
 * part is a member producing an opinion nobody asked for.
 */
export function validateDivision(team: Team, slots: Slot[]): void {
  const memberIds = new Set<string>();
  const jobKeys = new Set<string>();

  const workers = team.members.filter((member) => member.role !== "reviewer" && member.role !== "coordinator");
  for (const member of workers) {
    if (memberIds.has(member.id)) throw new TeamPlanError(`duplicate member id: ${member.id}`);
    memberIds.add(member.id);
    if (!member.job.trim()) throw new TeamPlanError(`member ${member.name} has no job`);
    for (const scope of member.toolScopes) {
      if (!team.allowedToolScopes.includes(scope)) {
        throw new TeamPlanError(`member ${member.name} asks for ${scope}, which the team does not have`);
      }
    }
  }

  for (const slot of slots) {
    const key = slot.slotKey.trim();
    if (!key) throw new TeamPlanError("a part has no key");
    if (jobKeys.has(key)) throw new TeamPlanError(`two members own the same job: ${key}`);
    jobKeys.add(key);
    const coordinator = team.members.find(
      (candidate) => candidate.role === "coordinator" && candidate.id === slot.memberId,
    );
    if (coordinator) {
      // Whoever divides the work must not hand itself a part of it: it would be
      // the one deciding what to check and the one doing it.
      throw new TeamPlanError(`the coordinator cannot own a part of the work (${key})`);
    }
    const member = workers.find((candidate) => candidate.id === slot.memberId);
    if (!member) throw new TeamPlanError(`part ${key} names a member outside the team`);
    if (member.jobKey.trim() !== key) {
      throw new TeamPlanError(`part ${key} does not belong to ${member.name}`);
    }
  }

  const assigned = new Set(slots.map((slot) => slot.memberId));
  for (const memberId of memberIds) {
    if (!assigned.has(memberId)) {
      throw new TeamPlanError(`member ${memberId} was given no part`);
    }
  }
}

/**
 * Members get their own part and the team's task, never the chat transcript.
 * That is what keeps N members from costing N full conversations.
 */
export function buildMemberBrief(team: Team, task: string, member: TeamMember, job?: string): string {
  return [
    `الفريق: ${team.name}`,
    `المهمة: ${task}`,
    `شغلك إنت: ${(job ?? member.job).trim()}`,
    member.personality?.trim() ? `شخصيتك: ${member.personality.trim()}` : "",
    "اشتغل على شغلك إنت بس. متكتبش عن شغل حد تاني، ومتقولش إن المهمة كلها خلصت.",
  ].filter(Boolean).join("\n");
}

/** FNV-1a: a cheap content fingerprint, enough to notice two writers disagreeing. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Two members writing the same artifact with different content is a conflict,
 * not a merge. The board records it and the join step has to deal with it.
 */
export function detectConflicts(outcomes: MemberOutcome[]): Conflict[] {
  const byArtifact = new Map<string, MemberOutcome[]>();
  for (const outcome of outcomes) {
    if (!outcome.artifactKey || !outcome.content.trim()) continue;
    const list = byArtifact.get(outcome.artifactKey) ?? [];
    list.push(outcome);
    byArtifact.set(outcome.artifactKey, list);
  }

  const conflicts: Conflict[] = [];
  for (const [artifactKey, list] of byArtifact) {
    if (list.length < 2) continue;
    const fingerprints = new Set(list.map((outcome) => outcome.artifactHash ?? fingerprint(outcome.content)));
    if (fingerprints.size < 2) continue;
    conflicts.push({
      artifactKey,
      members: list.map((outcome) => outcome.memberId),
      slotKeys: list.map((outcome) => outcome.slotKey),
    });
  }
  return conflicts;
}

/**
 * Run one team task: divide, work in parallel, join.
 *
 * Members start together, each claims its own part, and the run closes with one
 * joined deliverable that says who contributed. The coordinator is the only
 * writer to the user; members only ever write board rows.
 */
export async function runTeamTask(input: {
  runId: string;
  team: Team;
  task: string;
  memberLimit?: number;
  deps: TeamRunDeps;
}): Promise<TeamRunResult> {
  const { runId, team, task, deps } = input;
  const slots = await (deps.divide ?? ((target, work) => divideTeamWork(target, work, input.memberLimit)))(team, task);
  validateDivision(team, slots);
  const membersById = new Map(team.members.map((member) => [member.id, member]));
  const reviewer = team.members.find((member) => member.role === "reviewer") ?? null;
  const maxReviewRounds = Math.max(0, Math.min(deps.maxReviewRounds ?? 1, 3));
  const latest = new Map<string, MemberOutcome>();

  await deps.board.openRun({
    runId,
    userId: team.userId,
    teamId: team.id,
    task,
    budgetCalls: deps.budget.total,
  });

  // One pass of the work. A revision pass is the same pass with the reviewer's
  // notes attached, so nothing about claiming or spending changes on a retry.
  const workRound = async (revision: ReviewResult | null, targets: Slot[] = slots): Promise<void> => {
    await Promise.all(targets.map(async (slot): Promise<void> => {
      const member = membersById.get(slot.memberId) as TeamMember;
      const claim = await deps.board.claim({
        runId,
        userId: team.userId,
        teamId: team.id,
        slotKey: slot.slotKey,
        memberId: member.id,
      });

      if (!claim.claimed) {
        await deps.board.append({
          runId,
          userId: team.userId,
          kind: "failed",
          slotKey: slot.slotKey,
          memberId: member.id,
          summary: `تعذر بدء الشغل: ${claim.reason}`,
          payload: { reason: claim.reason },
        });
        latest.set(member.id, {
          memberId: member.id,
          memberName: member.name,
          slotKey: slot.slotKey,
          status: "skipped",
          content: "",
          calls: 0,
          error: claim.reason,
        });
        return;
      }

      try {
        const outcome = await deps.runMember({
          team,
          member,
          slot,
          task,
          spendOneCall: () => deps.budget.trySpend(member.id, member.maxCalls),
          ...(revision
            ? {
              revision: {
                notes: revision.findings.map((finding) => finding.note),
                previous: latest.get(member.id)?.content ?? "",
              },
            }
            : {}),
        });
        await deps.board.release({
          runId,
          claimId: claim.claimId,
          status: outcome.status === "failed" ? "failed" : "completed",
        });
        await deps.board.append({
          runId,
          userId: team.userId,
          kind: outcome.status === "failed" ? "failed" : "result",
          slotKey: slot.slotKey,
          memberId: member.id,
          summary: summarize(outcome),
          payload: {
            status: outcome.status,
            calls: outcome.calls,
            round: revision ? "revision" : "first",
            artifact_key: outcome.artifactKey ?? null,
            artifact_hash: outcome.artifactHash ?? null,
            ...(outcome.error ? { error: outcome.error } : {}),
          },
        });
        latest.set(member.id, outcome);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await deps.board.release({ runId, claimId: claim.claimId, status: "failed" });
        await deps.board.append({
          runId,
          userId: team.userId,
          kind: "failed",
          slotKey: slot.slotKey,
          memberId: member.id,
          summary: `${member.name}: ${reason}`.slice(0, 400),
          payload: { error: reason },
        });
        latest.set(member.id, {
          memberId: member.id,
          memberName: member.name,
          slotKey: slot.slotKey,
          status: "failed",
          content: "",
          calls: deps.budget.spentBy(member.id),
          error: reason,
        });
      }
    }));
  };

  const collect = (): MemberOutcome[] =>
    slots
      .map((slot) => latest.get(slot.memberId))
      .filter((outcome): outcome is MemberOutcome => Boolean(outcome))
      .map((outcome) => ({
        ...outcome,
        jobLabel: outcome.jobLabel ?? membersById.get(outcome.memberId)?.jobLabel ?? "",
      }));

  const budgetNow = () => ({
    total: deps.budget.total,
    spent: deps.budget.spentCalls,
    remaining: deps.budget.remainingCalls,
  });

  await workRound(null);
  let outcomes = collect();
  let conflicts = detectConflicts(outcomes);
  let joined = await deps.join({ team, task, outcomes, conflicts, budget: budgetNow() });

  const reviews: ReviewResult[] = [];
  let rounds = 0;

  if (reviewer) {
    const reviewStep = deps.review ?? reviewDeliverable;
    const missingNames = (): string[] =>
      collect().filter((outcome) => !outcome.content.trim()).map((outcome) => outcome.memberName);
    let review = await reviewStep({ team, task, joined, round: 0, incomplete: missingNames() });
    reviews.push(review);
    await deps.board.append({
      runId,
      userId: team.userId,
      kind: review.verdict === "approve" ? "result" : "note",
      slotKey: null,
      memberId: reviewer.id,
      summary: reviewLine(review).slice(0, 400),
      payload: { verdict: review.verdict, findings: review.findings, round: 0 },
    });

    while (review.verdict === "revise" && rounds < maxReviewRounds) {
      rounds += 1;
      await deps.board.append({
        runId,
        userId: team.userId,
        kind: "note",
        slotKey: null,
        memberId: reviewer.id,
        summary: `المراجعة رجّعت الشغل: ${review.findings.map((finding) => finding.note).join(" ")}`.slice(0, 400),
        payload: { round: rounds },
      });
      // Only the members who wrote the thing that was refused revise it. The
      // researcher does not re-run because the copy had a problem.
      const revisers = slots.filter((slot) => latest.get(slot.memberId)?.artifactKey);
      await workRound(review, revisers.length ? revisers : slots);
      outcomes = collect();
      conflicts = detectConflicts(outcomes);
      joined = await deps.join({ team, task, outcomes, conflicts, budget: budgetNow() });
      review = await reviewStep({ team, task, joined, round: rounds, incomplete: missingNames() });
      reviews.push(review);
      await deps.board.append({
        runId,
        userId: team.userId,
        kind: review.verdict === "approve" ? "result" : "note",
        slotKey: null,
        memberId: reviewer.id,
        summary: reviewLine(review).slice(0, 400),
        payload: { verdict: review.verdict, findings: review.findings, round: rounds },
      });
    }

    const line = reviewLine(review);
    joined = { ...joined, answer: `${joined.answer}\n\n${line}`, reviewLine: line };
  }

  for (const conflict of conflicts) {
    await deps.board.append({
      runId,
      userId: team.userId,
      kind: "conflict",
      slotKey: null,
      memberId: null,
      summary: `تعارض على ${conflict.artifactKey}: ${conflict.slotKeys.join(", ")}`.slice(0, 400),
      payload: { artifact_key: conflict.artifactKey, slot_keys: conflict.slotKeys, members: conflict.members },
    });
  }

  const completed = outcomes.filter((outcome) => outcome.status === "completed").length;
  const partial = outcomes.filter((outcome) => outcome.status === "partial").length;
  const unfinished = outcomes.filter((outcome) => outcome.status === "failed" || outcome.status === "skipped").length;
  // Work that the reviewer still refuses is not a clean run, whatever the
  // members think of their own output.
  const reviewUnmet = reviewer !== null && reviews.at(-1)?.verdict === "revise";
  const status: TeamRunStatus = completed === 0 && partial === 0
    ? "failed"
    : (unfinished > 0 || partial > 0 || conflicts.length > 0 || reviewUnmet ? "partial" : "completed");

  // One speaker, one deliverable. Members never reach the user directly, so
  // they cannot contradict each other in front of him, and the user gets the
  // joined job rather than one section per agent.
  await deps.board.append({
    runId,
    userId: team.userId,
    kind: "result",
    slotKey: null,
    memberId: null,
    summary: firstLine(joined.answer) || "النتيجة النهائية",
    payload: {
      answer: joined.answer,
      body: joined.body,
      title: joined.title,
      attribution: joined.attribution,
      caveat: joined.caveat,
      review: joined.reviewLine ?? null,
    },
  });

  await deps.board.closeRun({ runId, userId: team.userId, status });
  const rows = await deps.board.rows({ runId, userId: team.userId });

  return {
    runId,
    status,
    reviews,
    rounds,
    outcomes,
    conflicts,
    budget: budgetNow(),
    joined,
    rows,
  };
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0]?.trim().slice(0, 400) ?? "";
}

function summarize(outcome: MemberOutcome): string {
  const line = firstLine(outcome.content);
  if (line) return `${outcome.memberName}: ${line}`.slice(0, 400);
  return `${outcome.memberName}: ${outcome.status}${outcome.error ? ` (${outcome.error})` : ""}`.slice(0, 400);
}

/**
 * The deterministic join step: it folds the parts into one deliverable and
 * keeps provenance as a footer, so the user reads a finished job, not a pile of
 * opinions. It never invents content and never hides a missing part.
 *
 * The production join is one model call with the same contract: it receives the
 * parts and returns one body plus the contributor list. The attribution line
 * and the missing-part caveat stay either way.
 */
export function joinTeamResults(input: JoinInput): JoinedResult {
  const { team, task, outcomes, conflicts, budget } = input;
  const contributors = outcomes
    .filter((outcome) => outcome.content.trim().length > 0)
    .map((outcome) => ({
      memberId: outcome.memberId,
      memberName: outcome.memberName,
      slotKey: outcome.slotKey,
      status: outcome.status,
      jobLabel: outcome.jobLabel ?? "",
      note: outcome.status === "completed" ? `${outcome.calls} استدعاء` : (outcome.error ?? outcome.status),
    }));

  const body = outcomes
    .filter((outcome) => outcome.content.trim().length > 0)
    .map((outcome) => outcome.content.trim())
    .join("\n\n");

  const missing = outcomes.filter((outcome) => !outcome.content.trim());
  const caveats: string[] = [];
  if (missing.length) {
    caveats.push(`ناقص: ${missing.map((outcome) => outcome.memberName).join("، ")} ما خلصش شغله.`);
  }
  if (conflicts.length) {
    caveats.push(`في تعارض على: ${conflicts.map((conflict) => conflict.artifactKey).join("، ")}.`);
  }
  if (budget.remaining <= 0) {
    caveats.push("ميزانية التشغيل خلصت قبل ما الشغل يكمل.");
  }
  const caveat = caveats.length ? caveats.join(" ") : null;

  const lines = [task.trim(), "", body || "(مفيش شغل رجع من الفريق)", ""];
  if (caveat) {
    lines.push(caveat, "");
  }
  if (contributors.length) {
    // The person reads who did which part in their own words. The internal job
    // key stays on the board; it is not something a person is ever shown.
    lines.push(
      `شارك فيه: ${
        contributors
          .map((item) => (item.jobLabel ? `${item.memberName} — ${item.jobLabel}` : item.memberName))
          .join(" · ")
      }`,
    );
  } else {
    lines.push(`الفريق: ${team.name}`);
  }

  return {
    title: task.trim(),
    body,
    answer: lines.join("\n").trim(),
    attribution: contributors,
    caveat,
  };
}

export { getTeamReservationCallCount };

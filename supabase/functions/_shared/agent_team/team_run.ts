import type { TeamBoard } from "./board.ts";
import { TeamBudget, getTeamReservationCallCount, type SpendOutcome } from "./budget.ts";
import type {
  Conflict,
  JoinedResult,
  MemberOutcome,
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

export type MemberRunInput = {
  team: Team;
  member: TeamMember;
  slot: Slot;
  task: string;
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
  divide?(team: Team, task: string): Slot[];
  /** Runs one member's part through the central Agent loop. */
  runMember(input: MemberRunInput): Promise<MemberOutcome>;
  /** The join step, and the only speaker. One deliverable, not one section per member. */
  join(input: JoinInput): JoinedResult | Promise<JoinedResult>;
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

  const slots = team.members.map((member) => ({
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

  for (const member of team.members) {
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
    const member = team.members.find((candidate) => candidate.id === slot.memberId);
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
function buildMemberBrief(team: Team, task: string, member: TeamMember): string {
  return [
    `الفريق: ${team.name}`,
    `المهمة: ${task}`,
    `شغلك إنت: ${member.job}`,
    "اشتغل على شغلك إنت بس. متكتبش عن شغل حد تاني، ومتقولش إن المهمة كلها خلصت.",
  ].join("\n");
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
  const slots = (deps.divide ?? ((target, work) => divideTeamWork(target, work, input.memberLimit)))(team, task);
  validateDivision(team, slots);
  const membersById = new Map(team.members.map((member) => [member.id, member]));

  await deps.board.openRun({
    runId,
    userId: team.userId,
    teamId: team.id,
    task,
    budgetCalls: deps.budget.total,
  });

  // Members run at the same time. Each one owns a part, so no two of them can
  // ever be working the same job.
  const outcomes = await Promise.all(slots.map(async (slot): Promise<MemberOutcome> => {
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
      return {
        memberId: member.id,
        memberName: member.name,
        slotKey: slot.slotKey,
        status: "skipped",
        content: "",
        calls: 0,
        error: claim.reason,
      };
    }

    try {
      const outcome = await deps.runMember({
        team,
        member,
        slot,
        task,
        spendOneCall: () => deps.budget.trySpend(member.id, member.maxCalls),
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
          artifact_key: outcome.artifactKey ?? null,
          artifact_hash: outcome.artifactHash ?? null,
          ...(outcome.error ? { error: outcome.error } : {}),
        },
      });
      return outcome;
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
      return {
        memberId: member.id,
        memberName: member.name,
        slotKey: slot.slotKey,
        status: "failed",
        content: "",
        calls: deps.budget.spentBy(member.id),
        error: reason,
      };
    }
  }));

  const conflicts = detectConflicts(outcomes);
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
  const status: TeamRunStatus = completed === 0 && partial === 0
    ? "failed"
    : (unfinished > 0 || partial > 0 || conflicts.length > 0 ? "partial" : "completed");

  const budget = {
    total: deps.budget.total,
    spent: deps.budget.spentCalls,
    remaining: deps.budget.remainingCalls,
  };

  // One speaker, one deliverable. Members never reach the user directly, so
  // they cannot contradict each other in front of him, and the user gets the
  // joined job rather than one section per agent.
  const joined = await deps.join({ team, task, outcomes, conflicts, budget });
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
    },
  });

  await deps.board.closeRun({ runId, userId: team.userId, status });
  const rows = await deps.board.rows({ runId, userId: team.userId });

  return { runId, status, outcomes, conflicts, budget, joined, rows };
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
  // A spent budget is only a caveat when it actually cut the work short. A team that used every
  // call it had and still finished owes nobody an excuse: on 14 Dec a delivered company order
  // carried this sentence with nothing missing from it, which reads as a claim about his money
  // that is simply not true.
  const cutShort = outcomes.some((outcome) => outcome.status === "partial" || !outcome.content.trim());
  if (budget.remaining <= 0 && cutShort) {
    caveats.push("ميزانية التشغيل خلصت قبل ما الشغل يكمل.");
  }
  const caveat = caveats.length ? caveats.join(" ") : null;

  const lines = [task.trim(), "", body || "(مفيش شغل رجع من الفريق)", ""];
  if (caveat) {
    lines.push(caveat, "");
  }
  if (contributors.length) {
    lines.push(`شارك فيه: ${contributors.map((item) => `${item.memberName} → ${item.slotKey}`).join(" · ")}`);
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

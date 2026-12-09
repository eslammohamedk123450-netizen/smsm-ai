import type { Team } from "./types.ts";

export type SpendOutcome =
  | { ok: true; remaining: number; memberRemaining: number }
  | { ok: false; reason: "team_exhausted" | "member_cap" };

/**
 * One budget for the whole run, not one per agent.
 *
 * A per-agent budget means N credit holds, N settlements and a run that can
 * spend the user's balance while delivering nothing. One hold per run gives a
 * single number to settle and a single ceiling the user can see. Members get a
 * fair-share cap on top of it so one loud agent cannot eat the run.
 */
export class TeamBudget {
  readonly total: number;
  readonly fairShare: number;
  private spent = 0;
  private readonly perMember = new Map<string, number>();

  constructor(input: { totalCalls: number; memberCount: number }) {
    this.total = Math.max(0, Math.floor(input.totalCalls));
    this.fairShare = Math.max(1, Math.floor(this.total / Math.max(1, input.memberCount)));
  }

  /** Call before every model call. A member may never start a call it cannot afford. */
  trySpend(memberId: string, memberCap: number): SpendOutcome {
    if (this.spent >= this.total) return { ok: false, reason: "team_exhausted" };
    const used = this.perMember.get(memberId) ?? 0;
    const cap = Math.max(1, Math.min(Math.floor(memberCap), this.fairShare));
    if (used >= cap) return { ok: false, reason: "member_cap" };
    this.spent += 1;
    this.perMember.set(memberId, used + 1);
    return {
      ok: true,
      remaining: this.total - this.spent,
      memberRemaining: cap - used - 1,
    };
  }

  get spentCalls(): number {
    return this.spent;
  }

  get remainingCalls(): number {
    return this.total - this.spent;
  }

  get exhausted(): boolean {
    return this.spent >= this.total;
  }

  spentBy(memberId: string): number {
    return this.perMember.get(memberId) ?? 0;
  }
}

/**
 * How many provider calls the run's credit hold must cover before any member
 * starts: every member's capped share, plus one call for the composer.
 *
 * The hold is minted once, keyed by the run id, through the existing
 * `reserve_credits` RPC, so team spending settles through the same
 * `finalize_credits` path as every other agent request.
 */
export function getTeamReservationCallCount(team: Team): number {
  const fairShare = Math.max(1, Math.floor(team.budgetCalls / Math.max(1, team.members.length)));
  const memberCalls = team.members.reduce(
    (sum, member) => sum + Math.max(1, Math.min(member.maxCalls, fairShare)),
    0,
  );
  return Math.min(team.budgetCalls, memberCalls) + 1;
}

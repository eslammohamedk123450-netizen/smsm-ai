import type {
  BoardRow,
  ClaimOutcome,
  NewBoardRow,
  TeamRunStatus,
} from "./types.ts";

/**
 * The board is the only channel between members. It is append-only and every
 * row names its owner, so the same table is the audit trail, the duplicate-work
 * guard, and the activity feed the app renders.
 *
 * Claims are the one mutable part: a claim is a lease, and a dead member's
 * lease has to be reclaimable. Keeping them in their own table lets the board
 * stay append-only while a slot is claimed exactly once at a time.
 */
export interface TeamBoard {
  openRun(input: { runId: string; userId: string; teamId: string; task: string; budgetCalls: number }): Promise<void>;
  claim(input: {
    runId: string;
    userId: string;
    teamId: string;
    slotKey: string;
    memberId: string;
    leaseSeconds?: number;
  }): Promise<ClaimOutcome>;
  release(input: { runId: string; claimId: string; status: "completed" | "failed" | "released" }): Promise<void>;
  append(row: NewBoardRow): Promise<BoardRow>;
  rows(input: { runId: string; userId: string }): Promise<BoardRow[]>;
  closeRun(input: { runId: string; userId: string; status: TeamRunStatus }): Promise<void>;
}

/** A board call that crosses a user or team boundary is a bug, not a permission question. */
export class TeamScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TeamScopeError";
  }
}

type RunRecord = {
  runId: string;
  userId: string;
  teamId: string;
  status: TeamRunStatus;
  /** slotKey -> live claim */
  claims: Map<string, { claimId: string; memberId: string; attempt: number; leaseUntil: number }>;
  claimCount: number;
};

/**
 * In-memory board with the same rules as the SQL in
 * `supabase/migrations/20261209170000_agent_teams.sql`. It exists so the
 * coordination rules can be proven without a database, and it is deliberately
 * as strict as the database: unknown run, closed run, wrong team, wrong user,
 * duplicate claim and busy member all fail the same way.
 */
export function createMemoryBoard(input: {
  now?: () => number;
  /** slotKey -> the only member allowed to claim it. Mirrors the job_key check in SQL. */
  slotOwners?: Map<string, string>;
} = {}): TeamBoard {
  const now = input.now ?? (() => Date.now());
  const slotOwners = input.slotOwners ?? new Map<string, string>();
  const runs = new Map<string, RunRecord>();
  const rows: BoardRow[] = [];
  let seq = 0;

  const requireRun = (runId: string, userId: string, teamId?: string): RunRecord => {
    const run = runs.get(runId);
    if (!run) throw new TeamScopeError(`unknown run ${runId}`);
    if (run.userId !== userId) throw new TeamScopeError("run belongs to another user");
    if (teamId !== undefined && run.teamId !== teamId) throw new TeamScopeError("run belongs to another team");
    return run;
  };

  const push = (row: NewBoardRow): BoardRow => {
    seq += 1;
    const stored: BoardRow = {
      seq,
      runId: row.runId,
      userId: row.userId,
      kind: row.kind,
      slotKey: row.slotKey ?? null,
      memberId: row.memberId ?? null,
      summary: row.summary.slice(0, 400),
      payload: row.payload ?? {},
      at: new Date(now()).toISOString(),
    };
    rows.push(stored);
    return stored;
  };

  return {
    async openRun({ runId, userId, teamId, task, budgetCalls }) {
      if (runs.has(runId)) throw new TeamScopeError(`run ${runId} already opened`);
      runs.set(runId, { runId, userId, teamId, status: "running", claims: new Map(), claimCount: 0 });
      push({ runId, userId, kind: "run", summary: "run opened", payload: { task, budget_calls: budgetCalls } });
    },

    async claim({ runId, userId, teamId, slotKey, memberId, leaseSeconds = 90 }) {
      const run = requireRun(runId, userId, teamId);
      if (run.status !== "running") return { claimed: false, reason: "run_closed" };

      const owner = slotOwners.get(slotKey);
      if (owner !== undefined && owner !== memberId) return { claimed: false, reason: "out_of_scope" };

      // A dead member's lease has to be reclaimable, or one crash stalls the team.
      const existing = run.claims.get(slotKey);
      if (existing) {
        if (existing.leaseUntil > now()) {
          return existing.memberId === memberId
            ? { claimed: true, claimId: existing.claimId, attempt: existing.attempt }
            : { claimed: false, reason: "taken" };
        }
        run.claims.delete(slotKey);
      }

      for (const claim of run.claims.values()) {
        if (claim.memberId === memberId && claim.leaseUntil > now()) {
          return { claimed: false, reason: "member_busy" };
        }
      }

      run.claimCount += 1;
      const claim = {
        claimId: `claim-${run.claimCount}`,
        memberId,
        attempt: 1,
        leaseUntil: now() + leaseSeconds * 1000,
      };
      run.claims.set(slotKey, claim);
      push({
        runId,
        userId,
        kind: "claim",
        slotKey,
        memberId,
        summary: `claimed ${slotKey}`,
      });
      return { claimed: true, claimId: claim.claimId, attempt: claim.attempt };
    },

    async release({ runId, claimId, status }) {
      for (const run of runs.values()) {
        if (run.runId !== runId) continue;
        for (const [slotKey, claim] of run.claims) {
          if (claim.claimId !== claimId) continue;
          run.claims.delete(slotKey);
          push({
            runId,
            userId: run.userId,
            kind: status === "failed" ? "failed" : "released",
            slotKey,
            memberId: claim.memberId,
            summary: `claim ${status}`,
          });
          return;
        }
      }
      throw new TeamScopeError(`unknown claim ${claimId}`);
    },

    async append(row) {
      requireRun(row.runId, row.userId);
      return push(row);
    },

    async rows({ runId, userId }) {
      requireRun(runId, userId);
      return rows.filter((row) => row.runId === runId);
    },

    async closeRun({ runId, userId, status }) {
      const run = requireRun(runId, userId);
      run.status = status;
      for (const [slotKey, claim] of run.claims) {
        run.claims.delete(slotKey);
        void claim;
      }
      push({ runId, userId, kind: "run", summary: `run ${status}` });
    },
  };
}

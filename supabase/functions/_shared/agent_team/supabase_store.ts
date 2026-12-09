/**
 * The database half of the board.
 *
 * Everything here maps one-to-one onto the RPCs created by
 * `supabase/migrations/20261209170000_agent_teams.sql`. The rules live in SQL
 * because they have to hold when two edge-function instances run at once; this
 * file is only the typed door to them.
 *
 * Nothing in this file is called from the slice's tests. It is the wiring step
 * that turns the proven mechanism into production behaviour, and it is kept
 * beside the memory board so the two cannot drift apart silently.
 */
import type { TeamBoard } from "./board.ts";
import type { BoardKind, BoardRow, ClaimOutcome, NewBoardRow, TeamRunStatus } from "./types.ts";

type RpcResult = { data: unknown; error: unknown };

export type AgentTeamRpcClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult>;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function failure(scope: string, error: unknown): Error {
  const message = error instanceof Error
    ? error.message
    : typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message)
      : "database_error";
  return new Error(`${scope} failed: ${message}`);
}

export function createSupabaseTeamBoard(admin: AgentTeamRpcClient): TeamBoard {
  const call = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw failure(name, error);
    return asRecord(data);
  };

  return {
    async openRun({ runId, userId, teamId, task, budgetCalls }) {
      await call("open_agent_team_run", {
        p_run_id: runId,
        p_user_id: userId,
        p_team_id: teamId,
        p_task: task,
        p_budget_calls: budgetCalls,
      });
    },

    async claim({ runId, userId, teamId, slotKey, memberId, leaseSeconds }) {
      const result = await call("claim_agent_team_slot", {
        p_run_id: runId,
        p_user_id: userId,
        p_team_id: teamId,
        p_slot_key: slotKey,
        p_member_id: memberId,
        p_lease_seconds: leaseSeconds ?? 90,
      });
      if (result.claimed === true) {
        return {
          claimed: true,
          claimId: String(result.claim_id),
          attempt: Number(result.attempt ?? 1),
        } satisfies ClaimOutcome;
      }
      return {
        claimed: false,
        reason: (result.reason as "taken" | "member_busy" | "out_of_scope" | "run_closed" | "unknown_run") ?? "unknown_run",
      } satisfies ClaimOutcome;
    },

    async release({ runId, claimId, status }) {
      await call("close_agent_team_claim", { p_run_id: runId, p_claim_id: claimId, p_status: status });
    },

    async append(row: NewBoardRow) {
      const stored = await call("post_agent_team_board", {
        p_run_id: row.runId,
        p_user_id: row.userId,
        p_kind: row.kind,
        p_slot_key: row.slotKey ?? null,
        p_member_id: row.memberId ?? null,
        p_summary: row.summary,
        p_payload: row.payload ?? {},
      });
      return {
        seq: Number(stored.id ?? 0),
        runId: row.runId,
        userId: row.userId,
        kind: row.kind,
        slotKey: row.slotKey ?? null,
        memberId: row.memberId ?? null,
        summary: row.summary,
        payload: row.payload ?? {},
        at: String(stored.created_at ?? new Date().toISOString()),
      } satisfies BoardRow;
    },

    async rows({ runId, userId }) {
      const result = await call("agent_team_run_activity", { p_run_id: runId, p_user_id: userId });
      const list = Array.isArray(result.rows) ? result.rows : [];
      return list.map((value) => {
        const row = asRecord(value);
        return {
          seq: Number(row.id ?? 0),
          runId,
          userId,
          kind: String(row.kind ?? "note") as BoardKind,
          slotKey: row.slot_key === null || row.slot_key === undefined ? null : String(row.slot_key),
          memberId: row.member_id === null || row.member_id === undefined ? null : String(row.member_id),
          summary: String(row.summary ?? ""),
          payload: asRecord(row.payload),
          at: String(row.created_at ?? ""),
        } satisfies BoardRow;
      });
    },

    async closeRun({ runId, userId, status }) {
      await call("finish_agent_team_run", {
        p_run_id: runId,
        p_user_id: userId,
        p_status: status satisfies TeamRunStatus,
      });
    },
  };
}

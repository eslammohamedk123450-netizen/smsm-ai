// supabase/functions/_shared/job_claim.ts
//
// One generation per job.
//
// The queue hands a job to a second worker when the first worker's lease expires. Until tonight the
// second worker ran the whole turn again: the same objective reached the model twice, two answers
// were written, and the person saw both. The delivery claim in telegram_deliveries cannot prevent
// that, because it is taken when the message is about to be sent and the generation has already
// happened by then.
//
// So the claim is taken before any work runs, and its key is the job id. The first worker to insert
// wins and runs; a later worker reads the row, learns who has it, and does nothing.
//
// Two rules keep the claim from becoming a silent way to drop work:
//
//  - A claim that could not be taken is not permission to run. An error from the claim is reported
//    as `error`, and the caller finishes the job as failed so the queue's own retry comes back and
//    tries the claim again. Running on an unread claim is how the double gets written.
//  - A worker gives the claim back only when it knows it produced nothing. A worker that answered,
//    delivered, or even wrote a failure message keeps the claim, because the next worker would only
//    write the same thing again.

export interface JobClaimClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data?: unknown; error?: unknown }>;
}

export interface JobClaimResult {
  /** True when this worker took the claim and may run the job. */
  claimed: boolean;
  /** The worker that holds the claim, when someone else holds it. */
  claimedBy: string | null;
  claimedAt: string | null;
  /** Set when the claim could not be read at all. Never treated as a claim. */
  error?: string;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readClaim(data: unknown): JobClaimResult {
  const row = (data ?? null) as { claimed?: unknown; claimed_by?: unknown; claimed_at?: unknown } | null;
  return {
    claimed: row?.claimed === true,
    claimedBy: text(row?.claimed_by),
    claimedAt: text(row?.claimed_at),
  };
}

/** Take the job, or learn who already has it. */
export async function claimAgentJob(
  client: JobClaimClient,
  input: { jobId: string; kind: string; workerId: string; userId?: string | null },
): Promise<JobClaimResult> {
  if (!input.jobId) {
    return { claimed: false, claimedBy: null, claimedAt: null, error: "no_job_id" };
  }
  try {
    const { data, error } = await client.rpc("suly_claim_agent_job", {
      p_job_id: input.jobId,
      p_kind: input.kind,
      p_claimed_by: input.workerId,
      p_user_id: input.userId ?? null,
    });
    if (error) {
      return {
        claimed: false,
        claimedBy: null,
        claimedAt: null,
        error: String((error as { message?: unknown })?.message ?? "claim_failed").slice(0, 200),
      };
    }
    return readClaim(data);
  } catch (thrown) {
    return {
      claimed: false,
      claimedBy: null,
      claimedAt: null,
      error: String((thrown as Error)?.message ?? thrown).slice(0, 200),
    };
  }
}

/** Give the claim back, so a retry of this job may run it. */
export async function releaseAgentJobClaim(
  client: JobClaimClient,
  input: { jobId: string; workerId: string },
): Promise<boolean> {
  if (!input.jobId) return false;
  try {
    const { data, error } = await client.rpc("suly_release_agent_job_claim", {
      p_job_id: input.jobId,
      p_claimed_by: input.workerId,
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

/**
 * Give a claimed row back to the queue so another function can take it now, not after its lease.
 *
 * Releasing the claim row alone does not clear `locked_by`, `lease_until` or `status`, so a hand-off
 * that only released the claim left the job running for the rest of its lease and blocked its whole
 * lane. This is the other half.
 */
export async function requeueAgentTaskJob(
  client: JobClaimClient,
  input: { jobId: string; workerId: string },
): Promise<boolean> {
  if (!input.jobId) return false;
  try {
    const { data, error } = await client.rpc("suly_requeue_agent_task_job", {
      p_job_id: input.jobId,
      p_claimed_by: input.workerId,
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

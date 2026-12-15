// The claim that stops a reclaimed job from generating twice.
//
// The queue's lease is not a claim: a worker that dies is replaced, and the replacement used to run
// the whole turn again. These tests pin the three things that make the claim safe - the first
// worker wins, an unread claim never runs, and giving the claim back only happens for the worker
// that took it.
import { assertEquals } from "jsr:@std/assert@1";
import { claimAgentJob, releaseAgentJobClaim } from "./job_claim.ts";

function client(
  handler: (fn: string, args: Record<string, unknown>) => { data?: unknown; error?: unknown },
) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return handler(fn, args);
    },
  };
}

Deno.test("the first worker takes the job and the second learns who has it", async () => {
  const holders = new Map<string, string>();
  const c = client((fn, args) => {
    if (fn !== "suly_claim_agent_job") return { data: null };
    const jobId = String(args.p_job_id);
    if (!holders.has(jobId)) {
      holders.set(jobId, String(args.p_claimed_by));
      return { data: { claimed: true, claimed_by: null, claimed_at: "2026-12-15T20:00:00Z" } };
    }
    return {
      data: { claimed: false, claimed_by: holders.get(jobId), claimed_at: "2026-12-15T20:00:00Z" },
    };
  });

  const first = await claimAgentJob(c, { jobId: "job-1", kind: "chat_work", workerId: "worker-a" });
  assertEquals(first.claimed, true);

  const second = await claimAgentJob(c, { jobId: "job-1", kind: "chat_work", workerId: "worker-b" });
  assertEquals(second.claimed, false, "the second worker took a job that was already taken");
  assertEquals(second.claimedBy, "worker-a");

  assertEquals(c.calls.length, 2, "the claim was not asked of the database");
  assertEquals(c.calls[0].fn, "suly_claim_agent_job");
  assertEquals(c.calls[0].args.p_kind, "chat_work");
  assertEquals(c.calls[0].args.p_job_id, "job-1");
});

Deno.test("a claim that could not be read is not a claim", async () => {
  const c = client(() => ({ error: { message: "connection reset" } }));
  const result = await claimAgentJob(c, { jobId: "job-1", kind: "brain_task", workerId: "worker-a" });
  assertEquals(result.claimed, false, "an unread claim let the job run");
  assertEquals(typeof result.error, "string");
});

Deno.test("a job with no id is never claimed", async () => {
  const c = client(() => ({ data: { claimed: true } }));
  const result = await claimAgentJob(c, { jobId: "", kind: "chat_work", workerId: "worker-a" });
  assertEquals(result.claimed, false);
  assertEquals(result.error, "no_job_id");
  assertEquals(c.calls.length, 0, "the database was asked to claim a job that has no id");
});

Deno.test("giving the claim back is reported, and a refused release is not a success", async () => {
  const c = client((fn, args) => ({
    data: fn === "suly_release_agent_job_claim" ? args.p_claimed_by === "worker-a" : null,
  }));
  assertEquals(await releaseAgentJobClaim(c, { jobId: "job-1", workerId: "worker-a" }), true);
  assertEquals(await releaseAgentJobClaim(c, { jobId: "job-1", workerId: "worker-b" }), false);

  const failing = client(() => ({ error: { message: "boom" } }));
  assertEquals(await releaseAgentJobClaim(failing, { jobId: "job-1", workerId: "worker-a" }), false);
});

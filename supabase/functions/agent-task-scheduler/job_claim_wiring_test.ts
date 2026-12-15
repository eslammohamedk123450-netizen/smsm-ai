// Where the job claim runs, and where it is given back.
//
// The claim itself lives in _shared/job_claim.ts and is tested there. What this file pins is the
// ordering that makes it worth anything: taken before any handler runs, because a handler that has
// started has already begun the work; and given back on every path that produces nothing, because a
// claim kept by a worker that did nothing is a job nobody will ever run.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("the claim is taken before the first handler runs", () => {
  const claimAt = source.indexOf("const claim = await claimAgentJob(ctx.admin, {");
  const firstHandler = source.indexOf('if (job.job_type === "chat_work")');
  assertEquals(claimAt > 0, true, "the scheduler never claims the job");
  assertEquals(
    claimAt < firstHandler,
    true,
    "the claim is taken after a handler has already started the work",
  );
});

Deno.test("an unread claim and an already-claimed job both stop the run", () => {
  assertStringIncludes(source, "if (claim.error)");
  assertStringIncludes(source, "if (!claim.claimed)");
  assertStringIncludes(source, "duplicate: true");
  assertStringIncludes(source, "job_claim_unavailable");
});

Deno.test("every path that produces nothing gives the claim back", () => {
  const releases = (source.match(/releaseAgentJobClaim\(/g) ?? []).length;
  // Six since the hand-off: a job the worker owns (a document summary, or a chat_work the fallback
  // tick could not wake the worker for) releases this tick's claim in handJobToWorker, after the
  // wake, so a worker that claimed it in the meantime keeps it and an unwoken job stays queued.
  assertEquals(
    releases,
    6,
    "a path that produces nothing was added or removed without deciding what happens to the claim",
  );
});

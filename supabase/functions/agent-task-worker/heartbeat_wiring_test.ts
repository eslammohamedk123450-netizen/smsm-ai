// Where the lease heartbeat starts.
//
// The heartbeat is what keeps a long job's claim alive. It used to be started inside the brain_task
// branch, after the document_summary and chat_work early returns, so a summary that read 379 parts
// of a 272,638-character book outlived its 180 s lease with nothing renewing it: the row was
// requeued and the next run started the book again. This pins the order, not the code.
import { assertEquals } from "jsr:@std/assert@1";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("the lease heartbeat starts before the first job-type branch", () => {
  const heartbeatAt = source.indexOf('admin.rpc("heartbeat_agent_task_job"');
  const firstBranch = source.indexOf('if (job.job_type === "chat_work")');
  const summaryBranch = source.indexOf('if (job.job_type === "document_summary")');
  assertEquals(heartbeatAt > 0, true, "the worker never renews a lease");
  assertEquals(firstBranch > 0, true, "the chat_work branch is gone");
  assertEquals(heartbeatAt < firstBranch, true, "the heartbeat starts after the job types it has to keep alive");
  assertEquals(heartbeatAt < summaryBranch, true, "a document summary runs with nothing renewing its lease");
});

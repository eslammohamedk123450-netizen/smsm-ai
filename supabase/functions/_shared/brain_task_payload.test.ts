import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { readBrainTaskPayload } from "./brain_task_payload.ts";

const owner = "123e4567-e89b-42d3-a456-426614174000";
const other = "123e4567-e89b-42d3-a456-426614174001";
const taskId = "123e4567-e89b-42d3-a456-426614174002";
const jobId = "123e4567-e89b-42d3-a456-426614174003";

Deno.test("Brain task payload accepts valid owner, UUID and trimmed objective", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, objective: "  build a feature  " },
  }), { userId: owner, taskId, jobId, objective: "build a feature", companyPart: false });
});

Deno.test("Brain task payload carries the company-part flag the worker forwards", () => {
  const parsed = readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, objective: "اكتب الجزء بتاعك", company_part: true },
  });
  assertEquals(parsed?.companyPart, true);
  const plain = readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, objective: "build a feature", company_part: "yes" },
  });
  assertEquals(plain?.companyPart, false);
});

Deno.test("Brain task payload rejects cross-user identity", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: other, task_id: taskId, objective: "do work" },
  }), null);
});

Deno.test("Brain task payload rejects invalid task identifiers", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: "not-a-uuid", objective: "do work" },
  }), null);
});

Deno.test("Brain task payload rejects empty and oversized objectives", () => {
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, objective: "   " },
  }), null);
  assertEquals(readBrainTaskPayload({
    id: jobId,
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, objective: "x".repeat(50_001) },
  }), null);
});

Deno.test("Brain task payload rejects arrays and non-object payloads", () => {
  assertEquals(readBrainTaskPayload({ id: jobId, user_id: owner, payload: [] }), null);
  assertEquals(readBrainTaskPayload({ id: jobId, user_id: owner, payload: null }), null);
});

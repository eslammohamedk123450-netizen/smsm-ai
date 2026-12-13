/**
 * A device approval has to behave the same from a button, from a typed word, and after it
 * has expired. These are the rules, tested against a fake PostgREST.
 */

import { createDeviceApprovals, parseDeviceCallback, readTypedDecision } from "./device-approval.ts";
import { fakeDeviceDb, fakeFetch, jobRow } from "./device_fixtures.ts";
import { assert, assertEquals } from "./test_support.ts";

const JOB_ID = "11111111-1111-4111-8111-111111111111";

function approvals(db: ReturnType<typeof fakeDeviceDb>, now = () => new Date()) {
  return createDeviceApprovals({
    url: "https://project.supabase.co",
    serviceRoleKey: "service-role-key",
    fetchImpl: fakeFetch(db),
    now,
  });
}

Deno.test("a button carries a job id and a yes or no, and nothing else", () => {
  assertEquals(parseDeviceCallback(`dev:yes:${JOB_ID}`), { jobId: JOB_ID, decision: "approved" });
  assertEquals(parseDeviceCallback(`dev:no:${JOB_ID}`), { jobId: JOB_ID, decision: "denied" });
  assertEquals(parseDeviceCallback("dev:yes:not-a-uuid"), null);
  assertEquals(parseDeviceCallback("other:yes:" + JOB_ID), null);
  assertEquals(parseDeviceCallback(null), null);
});

Deno.test("a typed answer is narrow: ordinary Egyptian words are not a yes", () => {
  assertEquals(readTypedDecision("موافق"), "approved");
  assertEquals(readTypedDecision(" أيوه "), "approved");
  assertEquals(readTypedDecision("لأ"), "denied");
  assertEquals(readTypedDecision("مش موافق"), "denied");
  // These are conversation, not consent.
  assertEquals(readTypedDecision("تمام"), null);
  assertEquals(readTypedDecision("ماشي"), null);
  assertEquals(readTypedDecision("اي خدمة"), null);
});

Deno.test("a yes from the account that owns the machine is written for the bridge", async () => {
  const db = fakeDeviceDb({ links: [{ telegram_user_id: 777001, user_id: "user-1", revoked_at: null }], jobs: [jobRow()] });
  const result = await approvals(db).decide({ telegramUserId: 777001, jobId: JOB_ID, decision: "approved" });
  assert(result.ok, "the decision should be accepted");
  assertEquals(db.patches.length, 1);
  assertEquals(db.patches[0].body.decision, "approved");
  assertEquals(db.patches[0].body.status, undefined, "approving leaves the job for the bridge to run");
});

Deno.test("a no closes the job and carries no output", async () => {
  const db = fakeDeviceDb({ links: [{ telegram_user_id: 777001, user_id: "user-1", revoked_at: null }], jobs: [jobRow()] });
  const result = await approvals(db).decide({ telegramUserId: 777001, jobId: JOB_ID, decision: "denied" });
  assert(result.ok, "the decision should be accepted");
  assertEquals(db.patches[0].body.status, "denied");
  assertEquals((db.patches[0].body.result as { output: string }).output, "");
});

Deno.test("a card that has expired cannot be revived by a late yes", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: 777001, user_id: "user-1", revoked_at: null }],
    jobs: [jobRow({ approval_expires_at: new Date(Date.now() - 1000).toISOString() })],
  });
  const result = await approvals(db).decide({ telegramUserId: 777001, jobId: JOB_ID, decision: "approved" });
  assert(!result.ok, "an expired card must not be approved");
  assertEquals(db.patches[0].body.decision, "expired");
  assertEquals(db.patches[0].body.status, "denied");
});

Deno.test("another account cannot decide on this machine", async () => {
  const db = fakeDeviceDb({ links: [{ telegram_user_id: 999001, user_id: "user-2", revoked_at: null }], jobs: [jobRow()] });
  const result = await approvals(db).decide({ telegramUserId: 999001, jobId: JOB_ID, decision: "approved" });
  assert(!result.ok, "a stranger must be refused");
  assertEquals(db.patches.length, 0, "and nothing is written");
});

Deno.test("an unlinked Telegram account decides nothing", async () => {
  const db = fakeDeviceDb({ jobs: [jobRow()] });
  const result = await approvals(db).decide({ telegramUserId: 123456, jobId: JOB_ID, decision: "approved" });
  assert(!result.ok, "no link, no decision");
  assertEquals(db.patches.length, 0);
});

Deno.test("a job that is not waiting any more is not decided again", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: 777001, user_id: "user-1", revoked_at: null }],
    jobs: [jobRow({ status: "done" })],
  });
  const result = await approvals(db).decide({ telegramUserId: 777001, jobId: JOB_ID, decision: "approved" });
  assert(!result.ok, "a finished job cannot be approved");
  assertEquals(db.patches.length, 0);
});

Deno.test("the pending job a typed answer applies to is the newest one waiting", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: 777001, user_id: "user-1", revoked_at: null }],
    jobs: [
      jobRow({ id: "22222222-2222-4222-8222-222222222222" }),
      jobRow({ id: "33333333-3333-4333-8333-333333333333", status: "done" }),
    ],
  });
  const id = await approvals(db).pendingJobId(777001);
  assertEquals(id, "22222222-2222-4222-8222-222222222222");
});

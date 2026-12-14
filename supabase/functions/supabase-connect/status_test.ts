// The Supabase status row, checked against the function's own source.
//
// The bug this pins: status resolved the person from auth.uid() inside the database while the function
// called the database as the service role, so every call raised 42501 and the page said it could not ask.
// A source test is the honest guard here because the failure is which id gets passed, not what the
// handler returns once a row exists.
import { assert } from "jsr:@std/assert";

const SOURCE = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

function statusBranch(): string {
  const start = SOURCE.indexOf('if (action === "status")');
  assert(start > 0, "the status branch exists");
  const next = SOURCE.indexOf('if (action === "', start + 10);
  assert(next > start, "the status branch ends at the next action");
  return SOURCE.slice(start, next);
}

Deno.test("supabase-connect: status passes the caller's proved id to the status read", () => {
  const branch = statusBranch();
  assert(
    branch.includes('service.rpc("suly_supabase_connection_status", { p_user_id: userId })'),
    "the status read is given p_user_id",
  );
  const provedAt = branch.indexOf("const userId = await callerUserId(request);");
  const callAt = branch.indexOf('suly_supabase_connection_status", { p_user_id: userId }');
  assert(provedAt > 0 && callAt > provedAt, "the id is proved before it is used");
});

Deno.test("supabase-connect: status never calls the read that resolves the person from auth.uid()", () => {
  const branch = statusBranch();
  assert(
    !/rpc\("suly_supabase_connection_status"\s*\)/.test(branch),
    "no zero-argument status call, which is the call that raised 42501",
  );
});

Deno.test("supabase-connect: the status answer carries no token", () => {
  const branch = statusBranch();
  for (const field of ["access_token", "refresh_token", "token_expires_at"]) {
    assert(!branch.includes(field), `the status answer never names ${field}`);
  }
  for (const field of ["connected:", "scope:", "project_refs:"]) {
    assert(branch.includes(field), `the status answer names ${field}`);
  }
});

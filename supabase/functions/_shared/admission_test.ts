// supabase/functions/_shared/admission_test.ts
//
// The rule: an account that signed in without an invite is not admitted, and no shape of the row can
// be read as a yes. Run with:
//   deno test supabase/functions/_shared/admission_test.ts

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isAdmittedProfile } from "./admission.ts";

Deno.test("an account with no admission time is not admitted", () => {
  assertEquals(isAdmittedProfile(null), false);
  assertEquals(isAdmittedProfile(undefined), false);
  assertEquals(isAdmittedProfile({}), false);
  assertEquals(isAdmittedProfile({ admitted_at: null }), false);
  assertEquals(isAdmittedProfile({ admitted_at: "" }), false);
  assertEquals(isAdmittedProfile({ admitted_at: "   " }), false);
});

Deno.test("an account with an admission time is admitted", () => {
  assertEquals(isAdmittedProfile({ admitted_at: "2026-12-13T09:00:00+00:00" }), true);
  // The same row carries other columns; they must not change the answer.
  assertEquals(
    isAdmittedProfile(
      { admitted_at: "2026-12-13T09:00:00+00:00", is_banned: false, full_name: "x" } as never,
    ),
    true,
  );
});

// The skills that hand the work back to the person, one test each.
//
// Every family lane proves its hand_back skills in one loop ("every hand_back skill returns steps and
// makes no call at all"), which is the family's own proof. The gate registers a skill only when a
// test names it, so each of these is also named here: the same contract, asserted per skill, so the
// planner can be offered it and the catalog can show it.
import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import type { SkillContext } from "../types.ts";

const ctx: SkillContext = {
  supabase: {} as any,
  userId: "00000000-0000-0000-0000-000000000001",
  log: () => undefined,
};

const CASES: Array<{ id: string; input: Record<string, unknown> }> = [
  { id: "github.create_release", input: { owner: "eslammohamedk123450-netizen", repo: "smsm-ai", tag: "v1.0.9" } },
  { id: "github.fork_repo", input: { owner: "eslammohamedk123450-netizen", repo: "smsm-ai" } },
  { id: "github.change_repo_settings", input: { owner: "eslammohamedk123450-netizen", repo: "smsm-ai", change: "يبقى خاص" } },
  { id: "github.manage_collaborators", input: { owner: "eslammohamedk123450-netizen", repo: "smsm-ai", login: "octocat" } },
  { id: "calendar.share_calendar", input: { person: "sara@example.org" } },
  { id: "calendar.delete_calendar", input: { calendar_name: "تقويم الشغل" } },
  { id: "drive.share_file", input: { file_name: "خطة المشروع", person: "sara@example.org" } },
  { id: "drive.delete_file", input: { file_name: "خطة المشروع" } },
  { id: "gmail.forward_and_delegate", input: { target: "sara@example.org", mode: "تحويل" } },
  { id: "gmail.delete_permanently", input: { what: "كل رسائل مرسل معيّن" } },
];

for (const { id, input } of CASES) {
  Deno.test(`${id}: hands the work back as steps and calls nothing`, async () => {
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((target: string | URL | Request) => {
      calls.push(String(target));
      return Promise.reject(new Error("a hand_back skill must not reach the network"));
    }) as typeof fetch;
    try {
      const result = await runSkill(id, input, ctx);
      assertEquals(result.ok, true, `${id}: ${result.text}`);
      assertStringIncludes(result.text, "ما ");
      assertEquals((result.data as { handoff: boolean }).handoff, true, id);
      assertEquals(calls.length, 0, `${id} must not reach the network`);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
}

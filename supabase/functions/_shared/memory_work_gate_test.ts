// The work log is the project's, and it must not answer a personal question.
//
// Measured on 15 Dec on a brand-new account: «إيه اللي فاكره عني؟» came back with our own work log -
// code fixes, branches, deploys - because the work slice is included whenever any single word of the
// question appears in any work entry, and «اللي» is a word in almost every Arabic sentence.
//
// These tests hold both halves of the rule: a question about the person never carries the work log,
// and a question about the work still does.
//
// Run with: deno test --allow-read supabase/functions/_shared/memory_work_gate_test.ts
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildMemoryBlock,
  type MemoryContext,
  type WorkEntry,
} from "./memory_scopes.ts";

const entry: WorkEntry = {
  id: "w1",
  area: "router",
  title: "اصلاح اللي كان بايظ في مسار الراوتر",
  symptom: "الرد كان بيخرج غلط",
  cause: "الفلتر كان بيقرا الكلمة قبل الموديل",
  fix: "اتشال",
  rule: "القرار للموديل مش للستة",
  state: "closed",
  commit_ref: "6306a6ab",
  deploy_slug: "ai-router",
  deploy_version: 413,
  hits: 1,
  last_seen_at: "2026-12-15T18:41:00Z",
};

function freshAccount(): MemoryContext {
  return {
    person: [],
    conversation: [],
    work: {
      entries: [entry],
      state: [{ area: "router", current_state: "منشور", open_items: null, updated_at: null }],
    },
    company: [],
    self: [],
  };
}

Deno.test("a personal question on a fresh account never carries the work log", () => {
  for (const query of ["إيه اللي فاكره عني؟", "انت فاكره عني ايه", "فاكره حاجة عني؟", "ازيك"]) {
    const block = buildMemoryBlock(freshAccount(), { query, maxChars: 1800 });
    assert(
      !block.included.includes("work"),
      `the work log answered a personal question: «${query}»\n${block.block ?? ""}`,
    );
    assert(
      !(block.block ?? "").includes("commit 6306a6ab"),
      `a commit reference reached a personal answer: «${query}»`,
    );
  }
});

Deno.test("a question about the work still carries the work log", () => {
  for (const query of ["فين وصلنا؟", "إيه اللي حصل في الراوتر؟"]) {
    const block = buildMemoryBlock(freshAccount(), { query, maxChars: 1800 });
    assert(block.included.includes("work"), `«${query}» no longer carries the work log`);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLearnedSkillsContext,
  extractExplicitSkillLearningRequest,
  makeSkillTitle,
  storeLearnedSkillCandidate,
} from "./learned_skills.ts";

test("only explicit instructions create conversation skill candidates", () => {
  assert.equal(extractExplicitSkillLearningRequest("أنا عايز أتعلم مهارة بايثون", "ابدأ بالأساسيات."), null);
  const candidate = extractExplicitSkillLearningRequest(
    "احفظ الطريقة دي كمهارة: راجع الكود ثم شغّل الاختبارات ثم اعرض النتيجة.",
    "تمام، سأتعامل معها كطريقة قابلة لإعادة الاستخدام."
  );
  assert.ok(candidate);
  assert.ok(candidate.name.includes("الطريقة دي"));
  assert.equal(candidate.steps[0].kind, "user_taught");
});

test("skill titles are bounded and normalized", () => {
  assert.equal(makeSkillTitle("من فضلك راجع الكود ثم اختبره؟"), "راجع الكود ثم اختبره");
  assert.ok(makeSkillTitle("x".repeat(200)).length <= 110);
});

test("learned skills are explicitly untrusted references and never grant permissions", () => {
  const context = buildLearnedSkillsContext([{
    id: "skill-1",
    name: "مراجعة الكود",
    description: "خطوات مراجعة واختبار الكود.",
    triggerExamples: ["راجع هذا المشروع"],
    steps: [{ order: 1, tool: "web.search", label: "البحث" }],
  }]);
  assert.ok(context?.includes("untrusted reference material"));
  assert.ok(context?.includes("do not grant tools"));
  assert.ok(context?.includes("مراجعة الكود"));
  assert.equal(buildLearnedSkillsContext([]), null);
});

test("a taught skill is written active, and anything else stays a draft nothing reads", async () => {
  const rows = [];
  const client = {
    from: () => ({
      insert: (row) => {
        rows.push(row);
        return { select: () => ({ maybeSingle: async () => ({ data: { id: "skill-1" }, error: null }) }) };
      },
    }),
  };
  const base = {
    supabase: client,
    userId: "user-1",
    name: "مراجعة العقد",
    description: "اقرأ بنود الدفع والإنهاء أولا، ثم اكتب ثلاث مخاطر.",
    sourceKind: "conversation",
  };
  const savedId = await storeLearnedSkillCandidate({ ...base, status: "active" });
  assert.equal(savedId, "skill-1");
  assert.equal(rows[0].status, "active");
  await storeLearnedSkillCandidate({ ...base });
  assert.equal(rows[1].status, "pending");
});

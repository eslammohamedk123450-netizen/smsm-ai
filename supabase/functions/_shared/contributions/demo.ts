// A real run of the contribution path: real links, real fetches, real proof.
//
//   deno run --allow-read --allow-env --allow-net \
//     supabase/functions/_shared/contributions/demo.ts
//
// Four links, four outcomes, in the order a person would meet them:
//   1. a skill file in his own repository           -> drafted, proven, live
//   2. his repository root (its README)             -> refused: no steps in it
//   3. a link from a service we do not read         -> refused by the service name
//   4. a fixture that asks for a tool we do not have -> refused by the tool name
//
// Nothing is written to a database here: the store is in memory, and the proof is the same proof
// the contributions function runs.
import { draftFromLink, proveDraft } from "./flow.ts";
import { memoryContributionStore } from "./store.ts";
import { parseSkillFile } from "./parse.ts";
import { checkToolSurface } from "./tools.ts";
import { SKILL_GATE } from "../../ai-router/skills/registry-gate.ts";
import type { ContributionRow, SkillDraft } from "./types.ts";

const USER = "00000000-0000-0000-0000-000000000001";
const AGENT_TOOLS = ["connected_app.status", "connected_app.read", "connected_app.read_multiple", "connected_app.write", "web.search"];
const registered = new Set<string>([...SKILL_GATE.verified.map((entry) => entry.id), ...AGENT_TOOLS]);

const MINE = "https://github.com/eslammohamedk123450-netizen/smsm-ai/blob/release/v1/.agents/skills/composio/SKILL.md";
const README = "https://github.com/eslammohamedk123450-netizen/smsm-ai";
const NOTION = "https://www.notion.so/suly/playbook-1a2b3c";

const FIXTURE = `---
name: دمج ملفات PDF
description: تدمج ملفين PDF في ملف واحد وتبعته للمستخدم.
when: لما أطلب دمج ملفين PDF
example: ادمج الملفين دول في ملف واحد
tools: pdf.merge
---

# دمج PDF

## Steps
1. خد الملفين من الرسالة
2. ادمجهم بـ \`pdf.merge\`
3. ابعت الملف الناتج
`;

function line(text = ""): void {
  console.log(text);
}

function header(title: string): void {
  line();
  line("=".repeat(72));
  line(title);
  line("=".repeat(72));
}

function showDraft(draft: SkillDraft): void {
  line(`الاسم: ${draft.name}`);
  line(`بتعمل إيه: ${draft.description.slice(0, 160)}`);
  line(`بتتستخدم: ${draft.whenToUse.slice(0, 160)}`);
  line(`الاختبار على: «${draft.triggerExample.slice(0, 120)}»`);
  line(`الخطوات: ${draft.steps.length}`);
  draft.steps.slice(0, 4).forEach((step, index) => line(`  ${index + 1}. ${step.slice(0, 110)}`));
  line(`الأدوات: ${draft.tools.length ? draft.tools.join(", ") : "من غير أدوات"}`);
  line(`المصدر: ${draft.source.owner}/${draft.source.repo} ${draft.source.path} @ ${draft.source.ref} (${draft.source.bytes} بايت)`);
}

function rowFor(draft: SkillDraft): ContributionRow {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    user_id: USER,
    name: draft.name,
    description: draft.description,
    when_to_use: draft.whenToUse,
    trigger_example: draft.triggerExample,
    steps: draft.steps,
    tools: draft.tools,
    source_kind: draft.source.kind,
    source_url: draft.source.url,
    source_ref: draft.source.ref,
    source_path: draft.source.path,
    source_sha: draft.source.sha,
    content_hash: draft.source.contentHash,
    bytes: draft.source.bytes,
    state: "drafted",
    refusal_code: null,
    refusal_detail: null,
    proof: null,
    learned_skill_id: null,
    visibility: "community",
    created_at: now,
    updated_at: now,
  };
}

const store = memoryContributionStore();
let failures = 0;
function check(condition: boolean, what: string): void {
  if (condition) {
    line(`  ok  ${what}`);
  } else {
    failures++;
    line(`  FAIL ${what}`);
  }
}

header("١) ملف مهارة في مستودعه: من لينك لحد ما تشتغل");
const first = await draftFromLink({ link: MINE, registeredTools: registered });
if (!first.ok) {
  line(`مرفوضة: ${first.refusal.code} | ${first.refusal.message}`);
  failures++;
} else {
  showDraft(first.draft);
  const row = rowFor(first.draft);
  await store.save(row);
  const proof = await proveDraft(first.draft, { userId: USER, registeredTools: registered });
  line();
  line(`مع المهارة: ${proof.green.detail}`);
  line(`من غيرها: ${proof.red.detail}`);
  line(`الحكم: ${proof.passed ? "شغالة" : "مش شغالة"} (${proof.code})`);
  await store.setState(row.id, proof.passed ? "proven" : "failed", { proof, learnedSkillId: proof.passed ? "learned-1" : undefined });
  check(proof.passed, "المهارة عدّت الاختبار وبقت شغالة");
  check(proof.green.ok === true && proof.green.found, "الطلب بتاعها بيلاقيها وكل خطوة وصلت");
  check(proof.red.found === false, "قبل ما تتثبت مش بتوصل للمساعد");
  check((await store.listCommunity()).length === 1, "ظهرت في مهارات الناس بعد ما اتثبتت");
}

header("٢) مستودعه نفسه (جذر المستودع): بيقترح المهارات اللي جواه");
const second = await draftFromLink({ link: README, registeredTools: registered });
if (second.ok) {
  line("اتقبلت (مش المفروض)");
  failures++;
} else {
  line(`مرفوضة: ${second.refusal.code}`);
  line(`اللي بيشوفه: ${second.refusal.message}`);
  const candidates = second.refusal.candidates ?? [];
  candidates.forEach((candidate) => line(`  - ${candidate.name}  ${candidate.path}`));
  check(second.refusal.code === "pick_one", "بدل ما يرفض، بيعرض ملفات المهارات اللي جوه المستودع");
  check(candidates.some((candidate) => candidate.path.endsWith(".agents/skills/composio/SKILL.md")), "وملف المهارة اللي في المستودع موجود في الاقتراح");
}

header("٣) لينك من خدمة مش بنقرا منها");
const third = await draftFromLink({ link: NOTION, registeredTools: registered });
if (third.ok) {
  line("اتقبلت (مش المفروض)");
  failures++;
} else {
  line(`مرفوضة: ${third.refusal.code}`);
  line(`اللي بيشوفه: ${third.refusal.message}`);
  check(third.refusal.code === "unsupported_service", "الرفض بيسمّي الخدمة");
  check(third.refusal.message.includes("Notion"), "الاسم مكتوب في الرسالة");
}

header("٤) مهارة بتطلب أداة مش عندنا (ملف تجربة، مش لينك)");
const parsed = parseSkillFile({ text: FIXTURE, path: "pdf-merge/SKILL.md" });
if (!parsed.ok) {
  line(`مرفوضة قبل الفحص: ${parsed.refusal.code}`);
  failures++;
} else {
  const refusal = checkToolSurface(parsed.parsed.tools, registered);
  if (!refusal) {
    line("اتقبلت (مش المفروض)");
    failures++;
  } else {
    line(`مرفوضة: ${refusal.code}`);
    line(`اللي بيشوفه: ${refusal.message}`);
    check(refusal.code === "missing_tool", "الرفض بيقول إن الأداة مش موجودة");
    check(refusal.message.includes("pdf.merge"), "اسم الأداة مكتوب في الرسالة");
  }
}

header(failures === 0 ? "الفحوص: كلها عدّت" : `الفحوص: ${failures} فشلت`);
Deno.exit(failures === 0 ? 0 : 1);

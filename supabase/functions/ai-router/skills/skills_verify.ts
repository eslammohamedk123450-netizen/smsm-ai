// End-to-end check of the skill layer, run with:
//   deno run --allow-env --allow-net --allow-read supabase/functions/ai-router/skills/skills_verify.ts
// It exercises the real registry, the real runner, the real file builders and the real agent loop.
// No Supabase, no network, no keys: the model and the uploader are stubs that record what they got.
import { BLOCKED, CATALOG_ONLY, SKILLS, getSkill, isSkillTool, skillAgentTools, skillCatalog } from "./registry.ts";
import { SKILL_GATE } from "./registry-gate.ts";
import { specFingerprint } from "./gate.ts";
import { runSkill } from "./runner.ts";
import { runAgentLoop } from "../agent/orchestrator.ts";
import type { SkillContext } from "./types.ts";

let failures = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const encoder = new TextEncoder();
function zipHas(bytes: Uint8Array, needle: string): boolean {
  const text = new TextDecoder("latin1").decode(bytes);
  return text.includes(needle);
}

function fakeCtx(capture: { system?: string; user?: string; uploads: Array<{ filename: string; mime: string; bytes: number }> }): SkillContext {
  return {
    supabase: {} as any,
    userId: "00000000-0000-0000-0000-000000000001",
    llm: async (options) => {
      capture.system = options.messages.find((m) => m.role === "system")?.content ?? "";
      capture.user = options.messages.find((m) => m.role === "user")?.content ?? "";
      return "نص ناتج من الموديل";
    },
    upload: async ({ bytes, filename, mime }) => {
      capture.uploads.push({ filename, mime, bytes: bytes.length });
      return { url: `https://example.invalid/${encodeURIComponent(filename)}`, path: `skills/${filename}` };
    },
    log: () => undefined,
  };
}

// 1. Registry and the gate behind it
check("registry has callable skills", SKILLS.length >= 20, `count=${SKILLS.length}`);
check("skill ids are unique", new Set(SKILLS.map((s) => s.id)).size === SKILLS.length);
// The catalogued-only list is empty on purpose. 7f67ea8c (13 Dec) removed the four skills that
// pointed at workers this platform does not have: a catalogued row promises work nothing here can
// do, which is worse than the row being absent. If one is added back this fails, and the person
// adding it has to name the worker it waits for instead of quietly re-enabling the promise.
check("catalog holds no unported skills, as decided in 7f67ea8c", CATALOG_ONLY.length === 0, `count=${CATALOG_ONLY.length}`);
check("catalog marks them needs_adaptation", CATALOG_ONLY.every((s) => s.status === "needs_adaptation"));
check("planner surface excludes catalog-only", !skillAgentTools().some((t) => CATALOG_ONLY.some((s) => s.id === t.name)));
check("planner surface excludes blocked skills", BLOCKED.every((entry) => !skillAgentTools().some((t) => t.name === entry.skill.id)));
check("getSkill refuses a blocked skill", BLOCKED.every((entry) => getSkill(entry.skill.id) === null));
check("every registered skill is on the planner surface", SKILLS.every((s) => isSkillTool(s.id)));
check("isSkillTool knows a registered skill and not a stranger", SKILLS.length > 0 && isSkillTool(SKILLS[0].id) && !isSkillTool("web.search"));
check("catalog rows carry provenance", skillCatalog().every((row) => typeof row.source === "string" && String(row.source).length > 0));

// The gate file is a RESULT, not the runner's placeholder.
//
// Measured 18 Dec: a gate run wrote registry-gate.ts from 2425 lines down to 1374 with runMs 0 and a
// fresh generatedAt, and the file was committed as if it were a result - every skill present, none
// proven. The runner writes exactly that placeholder before it starts, so the file it leaves behind
// when it dies early is indistinguishable from a good one by eye. Two things tell them apart, and both
// are checked here: a real run measured its time, and no entry still carries the bootstrap fingerprint.
const gateRunMs = Number((SKILL_GATE as { runMs?: unknown }).runMs ?? 0);
check("the gate on disk is a run, not the runner's placeholder", gateRunMs > 0, `runMs=${gateRunMs}`);
const bootstrap = (SKILL_GATE as { verified?: Array<{ fingerprint?: string }> }).verified ?? [];
check(
  "no gate entry is still the bootstrap placeholder",
  bootstrap.every((entry) => entry.fingerprint !== "bootstrap"),
  `entries=${bootstrap.filter((entry) => entry.fingerprint === "bootstrap").length}`,
);

// 1b. The gate is fresh: what is registered is still the code that was tested.
{
  const dir = new URL("./", import.meta.url);
  const stale = SKILLS.filter((skill) => {
    const entry = SKILL_GATE.verified.find((item) => item.id === skill.id);
    if (!entry) return true;
    const sources = entry.files.map((name) => Deno.readTextFileSync(new URL(name, dir)));
    return entry.fingerprint !== specFingerprint(skill, sources);
  });
  check("every registered skill is still the code that was tested", stale.length === 0, stale.map((s) => s.id).join(", "));
  const known = new Set([...SKILLS, ...BLOCKED.map((entry) => entry.skill)].map((s) => s.id));
  check("the gate names no skill the families do not define", SKILL_GATE.verified.every((e) => known.has(e.id)) && SKILL_GATE.refused.every((e) => known.has(e.id)));
  check("every skill is either registered or refused with a reason", SKILLS.length + BLOCKED.length === known.size);
}

// 2. A text skill runs its Studio instruction on the pool
{
  const capture: { system?: string; user?: string; uploads: Array<{ filename: string; mime: string; bytes: number }> } = { uploads: [] };
  const result = await runSkill("writing.translate", { text: "السلام عليكم", to: "English" }, fakeCtx(capture));
  check("writing.translate returns ok", result.ok === true);
  check("writing.translate returns the model answer", result.text.includes("نص ناتج من الموديل"));
  check("writing.translate carries the no-invention rule", (capture.system ?? "").includes("قاعدة ملزمة تسبق أي تعليم آخر"));
  check("writing.translate carries the Studio instruction", (capture.system ?? "").includes("ترجم النص التالي إلى اللغة المطلوبة"));
  check("writing.translate passes the user text", (capture.user ?? "") === "السلام عليكم");
  const long = await runSkill("writing.proofread", { text: "ا".repeat(5000) }, fakeCtx(capture));
  check("a text skill refuses over-long input in words", long.ok === false && long.refused === "too_long");
}

// 3. Word
{
  const capture: { uploads: Array<{ filename: string; mime: string; bytes: number }> } = { uploads: [] };
  const result = await runSkill("document.word", { title: "تقرير تجريبي", content: "# عنوان\n- نقطة أولى\n- نقطة ثانية\n\nفقرة." }, fakeCtx(capture));
  check("document.word returns ok", result.ok === true, result.text);
  check("document.word produced one file", (result.files?.length ?? 0) === 1);
  check("document.word uploaded a docx", capture.uploads[0]?.mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  check("document.word name ends with .docx", (result.files?.[0]?.name ?? "").endsWith(".docx"));
  check("document.word link is a real url", (result.files?.[0]?.url ?? "").startsWith("https://"));
  check("document.word file is bigger than 1KB", (capture.uploads[0]?.bytes ?? 0) > 1000, `bytes=${capture.uploads[0]?.bytes}`);
}

// 4. Excel and PowerPoint, through the same runner and the same builders
{
  const capture: { uploads: Array<{ filename: string; mime: string; bytes: number }> } = { uploads: [] };
  const excel = await runSkill(
    "document.excel",
    { sheets: [{ name: "المبيعات", rows: [["الشهر", "القيمة"], ["يناير", 1200], ["فبراير", 980]] }] },
    fakeCtx(capture),
  );
  check("document.excel returns ok", excel.ok === true, excel.text);
  check("document.excel uploaded an xlsx", capture.uploads[0]?.mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

  const deck = await runSkill(
    "document.presentation",
    {
      title: "عرض تجريبي",
      subtitle: "اختبار المهارة",
      slides: [
        { title: "المشكلة", bullets: ["بطء التسليم: سببان", "تكلفة عالية: ثلاثة أضعاف"] },
        { title: "الحل", bullets: ["أتمتة: خطوة أولى", "قياس: كل أسبوع"] },
      ],
    },
    fakeCtx(capture),
  );
  check("document.presentation returns ok", deck.ok === true, deck.text);
  check(
    "document.presentation uploaded a pptx",
    capture.uploads[1]?.mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  );
}

// 5. Refusals stay in words
{
  const capture: { uploads: Array<{ filename: string; mime: string; bytes: number }> } = { uploads: [] };
  const empty = await runSkill("document.word", { title: "فارغ", content: "   " }, fakeCtx(capture));
  check("document.word refuses empty content", empty.ok === false && empty.refused === "no_content");
  const badUrl = await runSkill("reading.link_summary", { url: "http://localhost:8080/x" }, fakeCtx(capture));
  check("reading.link_summary refuses a private address", badUrl.ok === false && badUrl.refused === "bad_url");
  const noKey = await runSkill("research.deep_search", { query: "أسعار الذهب" }, fakeCtx(capture));
  check("research.deep_search refuses without a search key", noKey.ok === false);
}

// 5b. PDF, including Arabic (needs network for the Amiri font on first use)
{
  const capture: { uploads: Array<{ filename: string; mime: string; bytes: number }> } = { uploads: [] };
  // The writer lives in functions/v1/document-render now, so the gate calls that handler directly
  // in-process: the real pdf-lib, the real font, a real file. A stub here would make the gate green
  // about bytes nobody built.
  // The handler refuses a call that does not carry the platform's own key, so the gate sets the same
  // variable the deploy environment carries and sends it. Only the transport is simulated here; the
  // renderer, the font and the file are the real ones.
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "gate-local-service-role");
  const renderer = await import("../../document-render/index.ts");
  const ctx = fakeCtx(capture);
  (ctx as any).httpFetch = (input: string | URL | Request, init?: RequestInit) =>
    renderer.handleRenderRequest(new Request(input as string, init));
  const result = await runSkill("document.pdf", { title: "ملف تجريبي", content: "# عنوان\n\nنص عربي للاختبار." }, ctx);
  check("document.pdf returns ok", result.ok === true, result.text);
  check("document.pdf uploaded a pdf", capture.uploads[0]?.mime === "application/pdf");
  check("document.pdf is bigger than 100KB (embedded Arabic font)", (capture.uploads[0]?.bytes ?? 0) > 100_000, `bytes=${capture.uploads[0]?.bytes}`);
}

// 6. The real agent loop reaches a skill and keeps its result
{
  const capture: { uploads: Array<{ filename: string; mime: string; bytes: number }> } = { uploads: [] };
  const ctx = fakeCtx(capture);
  const executed: string[] = [];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "اعمل لي ملف Word فيه ملخص المشروع" }],
    tools: skillAgentTools(),
    plan: async (_messages, _tools, step) =>
      step === 0
        ? { action: "tool", tool: "document.word", input: { title: "ملخص المشروع", content: "## الهدف\n- تسليم أسرع\n- تكلفة أقل" } }
        : { action: "respond", answer: "جهزت لك الملف." },
    execute: async (tool, input) => {
      executed.push(tool);
      return await runSkill(tool, input, ctx);
    },
  });
  check("agent loop completed", result.status === "completed", JSON.stringify(result).slice(0, 200));
  check("agent loop executed the skill once", executed.length === 1 && executed[0] === "document.word");
  check("agent loop produced the file", capture.uploads.length === 1);
  check("agent loop answered after the tool", result.status === "completed" && result.answer === "جهزت لك الملف.");
}

// 7. The tool surface the planner reads
{
  const tools = skillAgentTools();
  const word = tools.find((t) => t.name === "document.word");
  check("tool surface has a schema for each skill", tools.every((t) => !!t.inputSchema && (t.inputSchema as any).type === "object"));
  // 99511247 (14 Dec) made the title optional on purpose: «اعمل ملف نصي فيه 3 سطور» used to come
  // back as a question about the file's name. The content is still the one thing the skill cannot
  // invent. Both halves are asserted, because either one reversed changes what the person is asked
  // for: a title required again, or a content that stops being required.
  const wordRequired = JSON.stringify((word?.inputSchema as any)?.required);
  check("document.word requires the content and not the title, as decided in 99511247", wordRequired === '["content"]', wordRequired ?? "missing");
  check(
    "document.word still promises the name it uses when no title is given",
    String((word?.inputSchema as any)?.properties?.title?.description ?? "").includes("ملف"),
    "the title prop must keep the default-name sentence",
  );
  // Only a skill that changes something outside this app carries an approval step, and every one
  // of those does: the loop must stop before it, never after.
  check(
    "approval is carried by write skills and only those",
    tools.every((t) => t.requiresApproval === (t.effect === "write")) && tools.some((t) => t.effect === "write"),
  );
}

// 8. Design: infographic and logo run server-side and return real SVG files
{
  const uploads: Array<{ filename: string; mime: string; text: string }> = [];
  const ctx = (reply: string): SkillContext => ({
    supabase: {} as any,
    userId: "00000000-0000-0000-0000-000000000001",
    llm: async () => reply,
    upload: async ({ bytes, filename, mime }) => {
      uploads.push({ filename, mime, text: new TextDecoder().decode(bytes) });
      return { url: `https://example.invalid/${encodeURIComponent(filename)}`, path: `skills/${filename}` };
    },
  });
  const chart = "```json\n" + JSON.stringify({ kind: "chart", title: "مبيعات", chart: { type: "bar", labels: ["يناير", "فبراير"], datasets: [{ label: "م", data: [120, 150] }] } }) + "\n```";
  const inf = await runSkill("design.infographic", { text: "ارسم مبيعات يناير 120 وفبراير 150" }, ctx(chart));
  check("design.infographic returns ok", inf.ok === true, inf.text);
  check("design.infographic uploaded a well-formed svg", uploads[0]?.text.startsWith("<svg") && uploads[0].text.endsWith("</svg>") && uploads[0].filename.endsWith(".svg"));
  check("design.infographic drew both bars with the user's numbers", (uploads[0]?.text.match(/<rect /g)?.length ?? 0) >= 4 && uploads[0].text.includes("١٢٠") && uploads[0].text.includes("١٥٠"));
  const bad = await runSkill("design.infographic", { text: "ارسم لي شيئاً جميلاً جداً" }, ctx("لا أستطيع"));
  check("design.infographic refuses when the model returns no data", bad.ok === false && bad.refused === "bad_data");
  const hostile = "```svg\n<svg viewBox=\"0 0 512 512\" onload=\"x()\"><script>x()</script><foreignObject><iframe src=\"a\"/></foreignObject><image href=\"https://e.com/a.png\"/><rect width=\"512\" height=\"512\" fill=\"#123\"/><a href=\"javascript:x()\"><text x=\"9\" y=\"9\">ركن</text></a><use href=\"https://e.com/s.svg#a\"/></svg>\n```";
  const logo = await runSkill("design.logo_svg", { text: "شعار لمقهى اسمه ركن" }, ctx(hostile));
  const svgOut = uploads[uploads.length - 1]?.text ?? "";
  check("design.logo_svg returns ok", logo.ok === true, logo.text);
  check("design.logo_svg strips script, handlers, iframes, images and external links", !/script|onload|iframe|foreignObject|<image|javascript:|e\.com/i.test(svgOut), svgOut);
  check("design.logo_svg keeps the drawing and the Arabic text", svgOut.includes("<rect") && svgOut.includes("ركن"));
  const noSvg = await runSkill("design.logo_svg", { text: "شعار لمقهى" }, ctx("هذا نص بلا شعار"));
  check("design.logo_svg refuses when the model returns no svg", noSvg.ok === false && noSvg.refused === "no_svg");
}

// 8. Design: infographic and logo run server-side and return real SVG files
{
  const uploads: Array<{ filename: string; mime: string; text: string }> = [];
  const ctx = (reply: string): SkillContext => ({
    supabase: {} as any,
    userId: "00000000-0000-0000-0000-000000000001",
    llm: async () => reply,
    upload: async ({ bytes, filename, mime }) => {
      uploads.push({ filename, mime, text: new TextDecoder().decode(bytes) });
      return { url: `https://example.invalid/${encodeURIComponent(filename)}`, path: `skills/${filename}` };
    },
  });
  const chart = "```json\n" + JSON.stringify({ kind: "chart", title: "مبيعات", chart: { type: "bar", labels: ["يناير", "فبراير"], datasets: [{ label: "م", data: [120, 150] }] } }) + "\n```";
  const inf = await runSkill("design.infographic", { text: "ارسم مبيعات يناير 120 وفبراير 150" }, ctx(chart));
  check("design.infographic returns ok", inf.ok === true, inf.text);
  check("design.infographic uploaded a well-formed svg", uploads[0]?.text.startsWith("<svg") && uploads[0].text.endsWith("</svg>") && uploads[0].filename.endsWith(".svg"));
  check("design.infographic drew both bars with the user's numbers", (uploads[0]?.text.match(/<rect /g)?.length ?? 0) >= 4 && uploads[0].text.includes("١٢٠") && uploads[0].text.includes("١٥٠"));
  const bad = await runSkill("design.infographic", { text: "ارسم لي شيئاً جميلاً جداً" }, ctx("لا أستطيع"));
  check("design.infographic refuses when the model returns no data", bad.ok === false && bad.refused === "bad_data");
  const hostile = "```svg\n<svg viewBox=\"0 0 512 512\" onload=\"x()\"><script>x()</script><foreignObject><iframe src=\"a\"/></foreignObject><image href=\"https://e.com/a.png\"/><rect width=\"512\" height=\"512\" fill=\"#123\"/><a href=\"javascript:x()\"><text x=\"9\" y=\"9\">ركن</text></a><use href=\"https://e.com/s.svg#a\"/></svg>\n```";
  const logo = await runSkill("design.logo_svg", { text: "شعار لمقهى اسمه ركن" }, ctx(hostile));
  const svgOut = uploads[uploads.length - 1]?.text ?? "";
  check("design.logo_svg returns ok", logo.ok === true, logo.text);
  check("design.logo_svg strips script, handlers, iframes, images and external links", !/script|onload|iframe|foreignObject|<image|javascript:|e\.com/i.test(svgOut), svgOut);
  check("design.logo_svg keeps the drawing and the Arabic text", svgOut.includes("<rect") && svgOut.includes("ركن"));
  const noSvg = await runSkill("design.logo_svg", { text: "شعار لمقهى" }, ctx("هذا نص بلا شعار"));
  check("design.logo_svg refuses when the model returns no svg", noSvg.ok === false && noSvg.refused === "no_svg");
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
if (failures > 0) Deno.exit(1);

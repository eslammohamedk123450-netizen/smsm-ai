import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { FREE_SKILLS, freeSkillIds, plannerSkillTools, SKILL_STEP_LABELS } from "./skill_tools.ts";
import { isSkillTool, getSkill } from "../skills/registry.ts";

const names = (text: string) => plannerSkillTools(text).map((tool) => tool.name);

Deno.test("a Word request offers the document builders the executor can already run", () => {
  const tools = plannerSkillTools("اعمل لي ملف Word فيه مقال عن فوائد المشي الصباحي");
  const got = tools.map((tool) => tool.name);
  assert(got.includes("document.word"), got.join(","));
  assert(got.includes("document.pdf"));
  const word = tools.find((tool) => tool.name === "document.word")!;
  assertEquals(word.requiresApproval, false);
  assertEquals((word.inputSchema as { required: string[] }).required.includes("content"), true);
  assertEquals(typeof word.description, "string");
  assert((word.description ?? "").length > 10);
});

Deno.test("a spreadsheet or a deck asks for its own builder", () => {
  assert(names("جهز لي ملف Excel بالمصروفات").includes("document.excel"));
  assert(names("اعمل عرض تقديمي عن المشروع").includes("document.presentation"));
});

Deno.test("a link in the message offers the reader, and a PDF link offers the PDF reader", () => {
  const got = names("لخص لي https://example.com/article");
  assert(got.includes("reading.link_summary"), got.join(","));
  assertEquals(got.includes("reading.pdf_text"), false);
  assert(names("اقرأ https://example.com/report.pdf").includes("reading.pdf_text"));
});

Deno.test("an ordinary question pays for no extra tools", () => {
  assertEquals(names("إزاي أطبخ رز؟"), []);
  assertEquals(names(""), []);
  assertEquals(names("صباح الخير"), []);
});

Deno.test("no metered skill is ever offered, whatever the message asks for", () => {
  const asked = plannerSkillTools("ابحثلي بحث عميق عن أسعار الذهب، واستخرج بيانات فاتورة، واقرأ الصورة دي");
  const got = asked.map((tool) => tool.name);
  for (const metered of ["research.deep_search", "reading.invoice_extract", "reading.ocr"]) {
    assertEquals(got.includes(metered), false, `${metered} is metered and must stay unreachable in free mode`);
  }
  for (const tool of asked) assert(FREE_SKILLS.includes(tool.name), tool.name);
});

Deno.test("every offered name is a skill the dispatcher will actually run", () => {
  assertEquals(freeSkillIds().length, FREE_SKILLS.length);
  for (const id of freeSkillIds()) {
    assertEquals(isSkillTool(id), true, `${id} would be offered but the executor cannot run it`);
    assert(getSkill(id) !== null);
  }
});

Deno.test("each offered tool carries a real schema and a step label the panel can show", () => {
  for (const tool of plannerSkillTools("اعمل ملف Word وملف Excel ولخص https://example.com/a")) {
    const schema = tool.inputSchema as { type?: string; properties?: Record<string, unknown> };
    assertEquals(schema.type, "object");
    assert(Object.keys(schema.properties ?? {}).length > 0, `${tool.name} has no properties`);
    const label = SKILL_STEP_LABELS[tool.name];
    assert(typeof label === "string" && label.length > 0, `${tool.name} has no step label`);
  }
});

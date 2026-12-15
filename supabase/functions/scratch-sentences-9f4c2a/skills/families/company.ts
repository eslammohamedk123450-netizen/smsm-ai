// الشركة الافتراضية، من الشات.
//
// The /company/ page and this family are one company. Every skill here builds the
// same request the page builds and hands it to the same handler, so an order sent
// from the bot is the order the page shows, the day book is the day book he opens,
// and the daily cap is the cap that stops both.
//
// The tool contracts live in `_shared/company/assistant.ts`, and the specs below
// read them instead of restating them: the schema the planner sees and the schema
// the executor validates against cannot drift, because they are one object.
//
// What writes is declared `write`, so the loop stops at a card showing the exact
// request before anything is sent or spent. Sending an order starts work that
// spends his credits, and a schedule spends again every morning, so both are
// writes even though neither moves money out of an account.
import {
  companyAssistantDeps,
  companyAssistantTools,
  executeCompanyAssistantTool,
  type CompanyAssistantToolName,
} from "../../../_shared/company/assistant.ts";
import { fail, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";

export const COMPANY_FAMILY = "company";

function declared(name: CompanyAssistantToolName) {
  const tool = companyAssistantTools.find((item) => item.name === name);
  if (!tool) throw new Error(`company_skill_missing_declaration:${name}`);
  return tool;
}

function schemaOf(name: CompanyAssistantToolName): { props: Record<string, unknown>; required: string[] } {
  const schema = declared(name).inputSchema as { properties?: Record<string, unknown>; required?: string[] };
  return { props: schema.properties ?? {}, required: schema.required ?? [] };
}

function run(tool: CompanyAssistantToolName, input: Record<string, unknown>, ctx: SkillContext): Promise<SkillResult> {
  return executeCompanyAssistantTool({
    tool,
    input,
    userId: ctx.userId,
    // A test passes its own stores; production builds them from the service client the router holds.
    deps: ctx.company ?? companyAssistantDeps(ctx.supabase, ctx.userId),
  }).then((result) => (result.ok
    ? { ok: true, text: result.text, data: result.data }
    : fail(result.text, result.refused)));
}

export const COMPANY_SKILLS: SkillSpec[] = [
  {
    id: "company.state",
    title: "حالة الشركة والنهاردة",
    family: COMPANY_FAMILY,
    description: declared("company.state").description,
    runner: "llm",
    effect: declared("company.state").effect,
    tier: "act",
    ...schemaOf("company.state"),
    source: "native: supabase/functions/_shared/company/handler.ts",
    status: "native",
    needs: ["companies migration applied"],
    run: (input, ctx) => run("company.state", input, ctx),
  },
  {
    id: "company.create",
    title: "شركة جديدة",
    family: COMPANY_FAMILY,
    description: declared("company.create").description,
    runner: "llm",
    effect: declared("company.create").effect,
    tier: "approve",
    requiresApproval: true,
    ...schemaOf("company.create"),
    source: "native: supabase/functions/_shared/company/roster.ts",
    status: "native",
    needs: ["companies migration applied"],
    run: (input, ctx) => run("company.create", input, ctx),
  },
  {
    id: "company.order",
    title: "أمر للشركة",
    family: COMPANY_FAMILY,
    description: declared("company.order").description,
    runner: "llm",
    effect: declared("company.order").effect,
    tier: "approve",
    requiresApproval: true,
    ...schemaOf("company.order"),
    source: "native: supabase/functions/_shared/company/handler.ts",
    status: "native",
    needs: ["companies migration applied", "the task queue running"],
    run: (input, ctx) => run("company.order", input, ctx),
  },
  {
    id: "company.answer",
    title: "رد على المدير",
    family: COMPANY_FAMILY,
    description: declared("company.answer").description,
    runner: "llm",
    effect: declared("company.answer").effect,
    tier: "approve",
    requiresApproval: true,
    ...schemaOf("company.answer"),
    source: "native: supabase/functions/_shared/company/conversation.ts",
    status: "native",
    needs: ["companies migration applied"],
    run: (input, ctx) => run("company.answer", input, ctx),
  },
  {
    id: "company.hire",
    title: "توظيف في قسم",
    family: COMPANY_FAMILY,
    description: declared("company.hire").description,
    runner: "llm",
    effect: declared("company.hire").effect,
    tier: "approve",
    requiresApproval: true,
    ...schemaOf("company.hire"),
    source: "native: supabase/functions/_shared/company/hiring.ts",
    status: "native",
    needs: ["companies migration applied"],
    run: (input, ctx) => run("company.hire", input, ctx),
  },
  {
    id: "company.schedule",
    title: "ميعاد يومي للشركة",
    family: COMPANY_FAMILY,
    description: declared("company.schedule").description,
    runner: "llm",
    effect: declared("company.schedule").effect,
    tier: "approve",
    requiresApproval: true,
    ...schemaOf("company.schedule"),
    source: "native: supabase/functions/_shared/company/schedules.ts",
    status: "native",
    needs: ["company schedules migration applied"],
    run: (input, ctx) => run("company.schedule", input, ctx),
  },
];

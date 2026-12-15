import type { AgentTool, AgentToolEffect } from "./orchestrator.ts";
import type { ActionBoundary } from "./routing_policy.ts";

export type RegisteredTool = AgentTool & {
  provider: "composio" | "tavily" | "internal";
  effect: AgentToolEffect;
  inputSchema: Record<string, unknown>;
  requiredCapabilities: string[];
  requiresApproval: boolean;
  /**
   * Where this tool sits on the execution boundary (see routing_policy.ts).
   * A tool that is not "proceed" always stops the loop before it runs, whatever
   * its own requiresApproval flag says, so the boundary cannot be lowered by
   * adding a row or forgetting a flag.
   */
  boundary: ActionBoundary;
};

const registry: RegisteredTool[] = [
  {
    name: "connected_app.status",
    description: "التحقق من حالة اتصال التطبيقات للمستخدم.",
    provider: "composio",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    requiredCapabilities: ["tools"],
    requiresApproval: false,
    boundary: "proceed",
    available: true,
  },
  {
    name: "connected_app.read",
    description: "قراءة بيانات من موصل واحد نشط عبر أداة آمنة.",
    provider: "composio",
    effect: "read",
    inputSchema: { type: "object", required: ["toolkit"], properties: { toolkit: { type: "string" } }, additionalProperties: false },
    requiredCapabilities: ["tools", "read"],
    requiresApproval: false,
    boundary: "proceed",
    available: true,
  },
  {
    // The company and its products, for the pruned prompt path: there the facts are six short lines
    // in the prompt, and the detail is here, called only when someone asks about the company or names
    // a product. Read-only, from one editable block in company_profile.ts.
    name: "company.facts",
    description: "الشركة والمنتجات: اسم الشركة ومؤسسها وسنة تأسيسها وخدماتها وموقعها، ووصف كل منتج (رفيق، سوميجا، بوابة الذكاء الاصطناعي، الاستوديو). نادِها لما يسأل عن الشركة أو عن منتج بالاسم.",
    provider: "internal",
    effect: "read",
    inputSchema: {
      type: "object",
      required: ["topic"],
      properties: { topic: { type: "string", enum: ["company", "rafiq", "somega", "portal", "studio", "all"] } },
      additionalProperties: false,
    },
    requiredCapabilities: ["tools"],
    requiresApproval: false,
    boundary: "proceed",
    available: true,
  },
  {
    // Fuel and butane prices for Egypt: read from a dated page at most once a week, and spoken with the
    // date of the decision that set them. The ministry's own homepage is one pricing decision behind, so
    // it is the source of the station guide and the mechanism, never of a price.
    name: "fuel.prices",
    description: "أسعار البنزين والسولار والبوتاجاز وغاز السيارات في مصر، بتاريخ قرار لجنة التسعير اللي حددها، ومعاها أرقام الشكاوى. نادِيها لما يسأل عن سعر وقود أو عن أسطوانة غاز.",
    provider: "internal",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: { product: { type: "string" } },
      additionalProperties: false,
    },
    requiredCapabilities: ["tools"],
    requiresApproval: false,
    boundary: "proceed",
    available: true,
  },
  {
    // The dollar rate for Egypt: the Central Bank's own published number, spoken with the date the
    // page prints and never with «النهارده» unless that date is today. The bank's site refuses our own
    // user agent, so the page is read through the search service; a refusal is a no-rate, never a guess.
    name: "currency.rate",
    description: "سعر صرف العملة الأجنبية مقابل الجنيه المصري من البنك المركزي المصري، بتاريخ نشرة البنك نفسه (شراء وبيع). نادِيها لما يسأل عن سعر الدولار أو اليورو أو أي عملة النهاردة.",
    provider: "internal",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: { currency: { type: "string", description: "العملة المطلوبة، زي USD أو دولار؛ الافتراضي الدولار." } },
      additionalProperties: false,
    },
    requiredCapabilities: ["tools"],
    requiresApproval: false,
    boundary: "proceed",
    available: true,
  },
  {
    name: "connected_app.read_multiple",
    description: "قراءة فقط من موصلات ذكرها المستخدم صراحة.",
    provider: "composio",
    effect: "read",
    inputSchema: { type: "object", required: ["toolkits"], properties: { toolkits: { type: "array", items: { type: "string" } } }, additionalProperties: false },
    requiredCapabilities: ["tools", "read"],
    requiresApproval: false,
    boundary: "proceed",
    available: true,
  },
  {
    name: "connected_app.write",
    description: "إرسال أو إنشاء أو تعديل عبر موصل واحد بعد موافقة صريحة.",
    provider: "composio",
    effect: "write",
    inputSchema: { type: "object", required: ["toolkit"], properties: { toolkit: { type: "string" } }, additionalProperties: false },
    requiredCapabilities: ["tools", "write"],
    requiresApproval: true,
    // Someone else sees the result: prepared and shown in full before it goes.
    boundary: "prepare_and_show",
    available: true,
  },
  {
    name: "web.search",
    // The description is the only place that says when to use it and when not to. It has to carry
    // both, because the decision is the model's now: the router used to read the sentence for a
    // search noun and run the search itself, so nothing had to explain the tool to anyone.
    description: "بحث حي في الويب. استخدمه لما الإجابة تعتمد على حاجة بتتغير أو مش معروفة ليك: سعر، ميعاد، نتيجة، خبر، مين شاغل منصب، أو محتوى صفحة. متستخدموش لتحية، رأي، كود، حساب، أو حاجة هو قالهالك قبل كده. مرتين في الدور الواحد كتير.",
    provider: "tavily",
    effect: "read",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", minLength: 1, maxLength: 2000, description: "صياغة البحث نفسها، مش الجملة كلها: الموضوع والمكان والزمان بالكلمات اللي هتلاقيها في صفحة، من غير أي طلب أو تعليمة." },
        topic: { type: "string", enum: ["general", "news"], description: "news لو السؤال عن أخبار أو حاجة حصلت النهاردة؛ general لغيره." },
        time_range: { type: "string", enum: ["day", "week", "month"], description: "قد إيه لورا تدور: day للنهاردة، week للأسبوع، month للشهر. سيبه فاضي لو السؤال مش مربوط بوقت." },
      },
      additionalProperties: false,
    },
    requiredCapabilities: ["web_search"],
    requiresApproval: false,
    boundary: "proceed",
    available: true,
  },
];

export function getAgentToolRegistry(): RegisteredTool[] {
  return registry.map((tool) => ({ ...tool, inputSchema: { ...tool.inputSchema }, requiredCapabilities: [...tool.requiredCapabilities] }));
}

export function getAgentTools(availability: Partial<Record<string, boolean>> = {}): AgentTool[] {
  return getAgentToolRegistry().map((tool) => ({
    name: tool.name,
    description: tool.description,
    effect: tool.effect,
    available: availability[tool.name] ?? tool.available,
    inputSchema: tool.inputSchema,
    // The boundary is the floor: a tool that is not "proceed" always stops for the
    // person, even if its own flag was left false.
    requiresApproval: tool.requiresApproval || tool.boundary !== "proceed",
  }));
}

export async function getAgentToolsFromDatabase(
  supabase: any,
  availability: Partial<Record<string, boolean>> = {},
): Promise<AgentTool[]> {
  const { data, error } = await supabase.from("agent_tool_registry").select("name,enabled");
  if (error) throw new Error("agent_tool_registry_unavailable");
  const enabledByName = new Map<string, boolean>();
  for (const row of (data ?? []) as Array<{ name?: unknown; enabled?: unknown }>) {
    if (typeof row.name === "string" && typeof row.enabled === "boolean") enabledByName.set(row.name, row.enabled);
  }
  // Database rows can enable/disable known adapters, but cannot grant new
  // execution code, downgrade write effects, or bypass approval requirements.
  const builtins = getAgentToolRegistry().map((tool) => ({
    name: tool.name,
    description: tool.description,
    effect: tool.effect,
    available: (enabledByName.get(tool.name) ?? false) && (availability[tool.name] ?? tool.available),
    inputSchema: tool.inputSchema,
    requiresApproval: tool.requiresApproval || tool.boundary !== "proceed",
  }));
  // Skills come from the code registry (../skills), not from a table: the registry is the source
  // of truth, and a row can only switch a skill off, never invent one or change what it does.
  // Imported here rather than at the top of this module, so a skills problem leaves Agent mode
  // running with the built-in tools instead of failing the whole function at boot.
  let skills: AgentTool[] = [];
  try {
    const { skillAgentTools } = await import("../skills/registry.ts");
    skills = skillAgentTools(availability).map((tool) => ({
      ...tool,
      available: (enabledByName.has(tool.name) ? enabledByName.get(tool.name) === true : true)
        && (availability[tool.name] ?? true),
    }));
  } catch (error) {
    console.error(JSON.stringify({ fn: "ai-router", skills_load_failed: String(error) }));
  }
  return [...builtins, ...skills];
}

// Built-in tools only. Skill ids are resolved and validated by the router itself (../skills), so
// this module never imports the skills code.
export function getRegisteredTool(name: string): RegisteredTool | null {
  return getAgentToolRegistry().find((tool) => tool.name === name) ?? null;
}

function validateSchemaValue(value: unknown, schemaValue: unknown, depth = 0): boolean {
  if (!schemaValue || typeof schemaValue !== "object" || Array.isArray(schemaValue) || depth > 8) return false;
  const schema = schemaValue as Record<string, unknown>;
  const type = schema.type;
  if (type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
      ? schema.properties as Record<string, unknown> : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    if (required.some((key) => typeof key !== "string" || record[key] === undefined)) return false;
    if (schema.additionalProperties === false && Object.keys(record).some((key) => !(key in properties))) return false;
    return Object.entries(record).every(([key, child]) => key in properties ? validateSchemaValue(child, properties[key], depth + 1) : schema.additionalProperties !== false);
  }
  if (type === "string") {
    if (typeof value !== "string") return false;
    if (typeof schema.minLength === "number" && value.length < schema.minLength) return false;
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return false;
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
    if (typeof schema.pattern === "string") {
      try { if (!new RegExp(schema.pattern).test(value)) return false; } catch { return false; }
    }
    return true;
  }
  if (type === "array") {
    if (!Array.isArray(value)) return false;
    if (typeof schema.minItems === "number" && value.length < schema.minItems) return false;
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) return false;
    return schema.items === undefined || value.every((item) => validateSchemaValue(item, schema.items, depth + 1));
  }
  if (type === "integer") return typeof value === "number" && Number.isInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  return false;
}

export function validateToolInput(tool: RegisteredTool, input: Record<string, unknown>): boolean {
  return validateSchemaValue(input, tool.inputSchema);
}

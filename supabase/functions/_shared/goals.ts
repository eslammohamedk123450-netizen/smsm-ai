// أهدافي and the agent's own name and personality, as the bot sees them.
//
// One record, two surfaces: the site reads the same rows through `suly_*_self`; the bot reads and
// writes them here through the `suly_service_*` functions, scoped to the user id the router
// already resolved. A goal set in the chat is the goal the site shows, and a check-in tapped on the
// site is the one the bot remembers in the morning.
//
// Nothing in this module reaches an outside system: every row it writes belongs to this app's own
// account data, which is why the skills built on it are `read` in the skill layer's sense (the same
// way the vault's permission request is: it writes an expiring row of our own and runs alone).
//
// The tool contracts are declared once, here, and the skills family reads them, so the schema the
// planner sees cannot drift from the schema this module validates against.

export interface GoalRow {
  id: string;
  title: string;
  detail: string | null;
  unit: string | null;
  target_value: number | null;
  current_value: number;
  status: "active" | "paused" | "done";
  progress_pct: number | null;
  checkin_count: number;
  last_checkin_day: string | null;
  checked_in_today: boolean;
  streak: number;
  started_on: string | null;
}

export interface GoalCheckin {
  day: string;
  note: string | null;
  value: number | null;
  created_at: string | null;
}

export interface GoalDetail extends GoalRow {
  checkins: GoalCheckin[];
}

export interface AgentPersona {
  name: string | null;
  personality: string | null;
}

export const PERSONA_NAME_MAX = 40;
export const PERSONA_TEXT_MAX = 600;
export const GOAL_TITLE_MAX = 120;

export const goalsTools = [
  {
    name: "goals.list",
    description:
      "اعرض أهداف المستخدم: كل هدف، نسبة تقدّمه، آخر متابعة، وهل اتسجلت متابعة النهاردة. استخدمها قبل أي كلام عن أهدافه وقبل تعديل هدف.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "goals.create",
    description:
      "أضف هدف جديد للمستخدم بعد ما يقول عايز يوصل لإيه. اكتب الهدف بكلامه هو، وحدد الرقم اللي بيقيسه لو ذكره.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: GOAL_TITLE_MAX },
        detail: { type: "string", maxLength: 600 },
        unit: { type: "string", minLength: 1, maxLength: 24 },
        target: { type: "number", exclusiveMinimum: 0 },
        current: { type: "number", minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "goals.update",
    description:
      "حدّث هدف موجود: غيّر الرقم اللي وصل له، أو أوقفه، أو رجّعه شغّال، أو صحّح عنوانه. استخدم عنوان الهدف زي ما المستخدم قاله.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["goal"],
      properties: {
        goal: { type: "string", minLength: 1, maxLength: GOAL_TITLE_MAX },
        current: { type: "number", minimum: 0 },
        status: { type: "string", enum: ["active", "paused", "done"] },
        title: { type: "string", minLength: 1, maxLength: GOAL_TITLE_MAX },
        detail: { type: "string", maxLength: 600 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "goals.checkin",
    description:
      "سجّل متابعة النهاردة لهدف: كلمة عن اللي عمله، والرقم اللي وصله لو قاله. متابعة واحدة في اليوم، وتاني متابعة نفس اليوم بتحدّثها.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["goal"],
      properties: {
        goal: { type: "string", minLength: 1, maxLength: GOAL_TITLE_MAX },
        note: { type: "string", maxLength: 500 },
        value: { type: "number", minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "persona.get",
    description: "اعرف الاسم والشخصية اللي المستخدم اختارهم لوكيله، قبل ما تعدّلهم أو لو سأل عنهم.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "persona.set",
    description:
      "سمّي الوكيل أو غيّر شخصيته بالاسم اللي المستخدم قاله. الاسم اللي بيتكلم بيه، والشخصية هي أسلوبه. المنتج نفسه اسمه سولينا وما يتغيّرش.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1, maxLength: PERSONA_NAME_MAX },
        personality: { type: "string", maxLength: PERSONA_TEXT_MAX },
      },
      additionalProperties: false,
    },
  },
];

/** The client shape these calls need; the router passes its service-role client. */
export interface GoalsClient {
  /** The real client returns a thenable builder rather than a promise, so both are accepted. */
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

const NOT_PROVISIONED =
  "جداول الأهداف لسه مش متطبّقة على السيرفر، فما حفظتش حاجة. محتاجة الميجريشن بتاعتها، وبعدها أشتغل عليها.";
const FAILED = "حصلت مشكلة وأنا بقرا الأهداف، فما عملتش حاجة. جرّب تاني بعد شوية.";
const NO_GOALS =
  "مفيش أهداف مسجّلة عندك لسه. قول لي عايز توصل لإيه وأنا أسجّله، ويبقى بيتابع معاك كل يوم.";

function rpcError(error: unknown): Error {
  const message = error && typeof error === "object" && "message" in error ? String((error as { message?: unknown }).message ?? "") : String(error ?? "");
  if (/PGRST202|Could not find the function|schema cache|does not exist|goal_title_required/i.test(message)) {
    return new Error(`goals_not_provisioned:${message}`);
  }
  return new Error(`goals_failed:${message}`);
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function fmtNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

/** «٢٤٪ من ٥٠٠ كلمة» — the one line the bot says about where a goal stands. */
export function progressLine(goal: GoalRow): string {
  const parts: string[] = [];
  if (goal.target_value !== null && goal.target_value > 0) {
    parts.push(`${fmtNumber(goal.current_value)} من ${fmtNumber(goal.target_value)}${goal.unit ? ` ${goal.unit}` : ""}`);
    if (goal.progress_pct !== null) parts.push(`${goal.progress_pct}%`);
  } else if (goal.current_value > 0) {
    parts.push(`${fmtNumber(goal.current_value)}${goal.unit ? ` ${goal.unit}` : ""}`);
  }
  if (goal.streak > 1) parts.push(`متتابع ${goal.streak} يوم`);
  if (goal.status === "done") parts.push("خلص");
  if (goal.status === "paused") parts.push("واقف مؤقتًا");
  return parts.join("، ");
}

/** What the bot says when asked what his goals are. Pure, so a test can call it with real rows. */
export function goalsListingText(goals: GoalRow[]): string {
  if (goals.length === 0) return NO_GOALS;
  const lines: string[] = [];
  const active = goals.filter((goal) => goal.status !== "done");
  const done = goals.filter((goal) => goal.status === "done");
  lines.push(active.length === 1 ? "عندك هدف واحد شغّال:" : `عندك ${active.length} أهداف شغّالة:`);
  for (const goal of active) {
    const where = progressLine(goal);
    const today = goal.checked_in_today ? "اتسجلت متابعة النهاردة" : "لسه ما اتسجلتش متابعة النهاردة";
    lines.push(`- «${goal.title}»${where ? `: ${where}` : ""}. ${today}.`);
  }
  if (done.length > 0) {
    lines.push(done.length === 1 ? "وخلّصت هدف:" : `وخلّصت ${done.length} أهداف:`);
    for (const goal of done) lines.push(`- «${goal.title}».`);
  }
  return lines.join("\n");
}

/** The goal the person meant. An id matches exactly; a title matches on the words he used. */
export function matchGoal(goals: GoalRow[], wanted: string): { goal: GoalRow | null; ambiguous: GoalRow[] } {
  const needle = wanted.trim().toLowerCase().replace(/\s+/g, " ");
  const byId = goals.find((goal) => goal.id === wanted.trim());
  if (byId) return { goal: byId, ambiguous: [] };
  const exact = goals.filter((goal) => goal.title.trim().toLowerCase().replace(/\s+/g, " ") === needle);
  if (exact.length === 1) return { goal: exact[0], ambiguous: [] };
  const partial = goals.filter((goal) => {
    const title = goal.title.trim().toLowerCase().replace(/\s+/g, " ");
    return title.includes(needle) || needle.includes(title);
  });
  if (partial.length === 1) return { goal: partial[0], ambiguous: [] };
  if (partial.length > 1) return { goal: null, ambiguous: partial };
  return { goal: null, ambiguous: [] };
}

async function readGoals(client: GoalsClient, userId: string): Promise<GoalRow[]> {
  const { data, error } = await client.rpc("suly_service_goals", { p_user_id: userId });
  if (error) throw rpcError(error);
  return Array.isArray(data) ? (data as GoalRow[]) : [];
}

async function readGoal(client: GoalsClient, userId: string, goalId: string): Promise<GoalDetail | null> {
  const { data, error } = await client.rpc("suly_service_goal", { p_user_id: userId, p_goal_id: goalId });
  if (error) throw rpcError(error);
  return data && typeof data === "object" ? (data as GoalDetail) : null;
}

/**
 * His goals, for the prompt. A read that fails is an empty list, not a failed turn: a chat must not
 * break because a table is not there yet, and the skills still answer for themselves when called.
 */
export async function loadGoalsForPrompt(client: GoalsClient, userId: string): Promise<GoalRow[]> {
  if (!userId) return [];
  try {
    return await readGoals(client, userId);
  } catch (error) {
    console.warn("Goals are unavailable for this request:", error instanceof Error ? error.message : String(error));
    return [];
  }
}

/** The name and personality he gave his agent, or null when he gave none (or it cannot be read). */
export async function loadAgentPersona(client: GoalsClient, userId: string): Promise<AgentPersona | null> {
  if (!userId) return null;
  try {
    const { data, error } = await client.rpc("suly_service_agent_persona", { p_user_id: userId });
    if (error) throw error;
    if (!data || typeof data !== "object") return null;
    const row = data as { name?: unknown; personality?: unknown };
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : null;
    const personality = typeof row.personality === "string" && row.personality.trim() ? row.personality.trim() : null;
    return name || personality ? { name, personality } : null;
  } catch (error) {
    console.warn("Agent persona is unavailable for this request:", error instanceof Error ? error.message : String(error));
    return null;
  }
}

export interface GoalsToolResult {
  ok: boolean;
  text: string;
  data?: unknown;
  refused?: string;
}

const BAD_GOAL_REFERENCE = (goals: GoalRow[]) =>
  goals.length === 0
    ? NO_GOALS
    : `مش عارف تقصد أنهي هدف. أهدافك دلوقتي: ${goals.map((goal) => `«${goal.title}»`).join("، ")}. قول لي اسم الهدف زي ما هو.`;

/**
 * Runs one goals/persona tool for one account. Every failure is words the person can act on, and
 * every success is built from the row the database just returned, never from the request.
 */
export async function executeGoalsTool(
  client: GoalsClient,
  userId: string,
  tool: string,
  input: Record<string, unknown>,
): Promise<GoalsToolResult> {
  try {
    if (tool === "goals.list") {
      const goals = await readGoals(client, userId);
      return { ok: true, text: goalsListingText(goals), data: { goals } };
    }

    if (tool === "goals.create") {
      const title = String(input.title ?? "").trim();
      if (!title) return { ok: false, text: "محتاج اسم الهدف الأول: عايز توصل لإيه؟", refused: "goal_title_required" };
      const { data, error } = await client.rpc("suly_service_goal_create", {
        p_user_id: userId,
        p_title: title,
        p_detail: input.detail ?? null,
        p_unit: input.unit ?? null,
        p_target: asNumber(input.target),
        p_current: asNumber(input.current),
      });
      if (error) throw rpcError(error);
      const goal = data as GoalRow | null;
      if (!goal || typeof goal !== "object") return { ok: false, text: FAILED, refused: "goal_not_saved" };
      const where = progressLine(goal);
      const lines = [
        `سجّلت الهدف: «${goal.title}».`,
        where ? `حالته دلوقتي: ${where}.` : "من غير رقم تحدده، فالمتابعة هتبقى بالكلام كل يوم.",
        "هتلاقيه في «أهدافي» على الموقع، وأقدر أسجّل متابعة النهاردة كل يوم من هنا.",
      ];
      return { ok: true, text: lines.join("\n"), data: { goal } };
    }

    if (tool === "goals.update" || tool === "goals.checkin") {
      const goals = await readGoals(client, userId);
      const { goal, ambiguous } = matchGoal(goals, String(input.goal ?? ""));
      if (!goal) {
        return {
          ok: false,
          text: ambiguous.length > 1 ? BAD_GOAL_REFERENCE(ambiguous) : BAD_GOAL_REFERENCE(goals),
          refused: "goal_not_found",
        };
      }
      if (tool === "goals.update") {
        const { data, error } = await client.rpc("suly_service_goal_update", {
          p_user_id: userId,
          p_goal_id: goal.id,
          p_current: asNumber(input.current),
          p_status: typeof input.status === "string" ? input.status : null,
          p_title: typeof input.title === "string" ? input.title : null,
          p_detail: typeof input.detail === "string" ? input.detail : null,
        });
        if (error) throw rpcError(error);
        const updated = data as GoalRow | null;
        if (!updated || typeof updated !== "object") return { ok: false, text: FAILED, refused: "goal_not_saved" };
        const where = progressLine(updated);
        return {
          ok: true,
          text: `حدّثت «${updated.title}»${where ? `: ${where}` : ""}.${updated.status === "done" ? " وده خلاص، مبروك." : ""}`,
          data: { goal: updated },
        };
      }
      const { data, error } = await client.rpc("suly_service_goal_checkin", {
        p_user_id: userId,
        p_goal_id: goal.id,
        p_note: typeof input.note === "string" ? input.note : null,
        p_value: asNumber(input.value),
      });
      if (error) throw rpcError(error);
      const checked = data as GoalDetail | null;
      if (!checked || typeof checked !== "object") return { ok: false, text: FAILED, refused: "goal_not_saved" };
      const where = progressLine(checked);
      const streak = checked.streak > 1 ? ` بقيت متتابع ${checked.streak} يوم.` : "";
      return {
        ok: true,
        text: `سجّلت متابعة النهاردة لـ«${checked.title}»${where ? `: ${where}` : ""}.${streak}`,
        data: { goal: checked },
      };
    }

    if (tool === "persona.get") {
      const { data, error } = await client.rpc("suly_service_agent_persona", { p_user_id: userId });
      if (error) throw rpcError(error);
      const persona = (data ?? {}) as AgentPersona;
      const lines = [
        persona.name ? `اسم وكيلك اللي انت اختاره: «${persona.name}».` : "وكيلك لسه من غير اسم خاص، واسمه سولينا.",
        persona.personality ? `شخصيته: «${persona.personality}».` : "ومن غير وصف شخصية زيادة.",
      ];
      return { ok: true, text: lines.join("\n"), data: { persona } };
    }

    if (tool === "persona.set") {
      const name = typeof input.name === "string" ? input.name.trim() : null;
      const personality = typeof input.personality === "string" ? input.personality.trim() : null;
      if (name !== null && name.length === 0) return { ok: false, text: "اكتب الاسم اللي عايزني أتسمى بيه.", refused: "persona_name_required" };
      if (name === null && personality === null) {
        return { ok: false, text: "محتاج الاسم أو وصف الشخصية اللي عايزها.", refused: "persona_empty" };
      }
      const { data, error } = await client.rpc("suly_service_agent_persona_set", {
        p_user_id: userId,
        p_name: name,
        p_personality: personality,
      });
      if (error) throw rpcError(error);
      const persona = (data ?? {}) as AgentPersona;
      const lines: string[] = [];
      if (name) lines.push(`تمام، اسمي عندك بقى «${persona.name ?? name}».`);
      if (personality) lines.push(`وشخصيتي: «${persona.personality ?? personality}».`);
      lines.push("ده بيتحفظ في حسابك، فأي مكان تفتح فيه سولينا هتلاقيني بنفس الاسم والطريقة.");
      return { ok: true, text: lines.join("\n"), data: { persona } };
    }

    return { ok: false, text: "الأداة دي مش معروفة.", refused: "unknown_tool" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? "");
    if (message.startsWith("goals_not_provisioned")) return { ok: false, text: NOT_PROVISIONED, refused: "goals_not_provisioned" };
    return { ok: false, text: FAILED, refused: "goals_unavailable" };
  }
}

export function isGoalsTool(name: string): boolean {
  return goalsTools.some((tool) => tool.name === name);
}

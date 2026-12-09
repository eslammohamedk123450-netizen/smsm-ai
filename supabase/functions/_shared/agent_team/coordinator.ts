/**
 * The coordinator: the one who divides the work.
 *
 * Before this, the division was written by hand. Here the coordinator reads the
 * task and the people it has, and says what each of them does. The rules that
 * make a division safe do not move: whatever it writes still goes through
 * `validateDivision`, it cannot hand itself a part, and it cannot hand the
 * reviewer a part either. A division that breaks a rule is sent back once with
 * the reason; a second failure stops the run before anyone spends a call.
 */
import { buildMemberBrief, TeamPlanError, validateDivision } from "./team_run.ts";
import type { ChatTurn, ModelCall } from "./model_gateway.ts";
import type { Slot, Team } from "./types.ts";

export type PlannedPart = { memberId: string; job: string };

/**
 * What makes a brief a brief.
 *
 * "اكتب النص" is not a job, it is a shrug: the member fills the gap with
 * whatever it feels like, and the result reads like a different brand every
 * time. A brief has to say who reads it, how it should sound, and what shape it
 * takes. These are enforced, not asked for.
 */
export function checkJobBrief(job: string, task = ""): string[] {
  const text = job.trim();
  const missing: string[] = [];
  // The division may not quietly change what the person asked for. If the
  // request says Egyptian colloquial, a part that asks for formal Arabic is a
  // different job than the one that was given.
  if (/عامية|مصري/.test(task)) {
    if (!/عامية/.test(text)) missing.push("الطلب عايز عامية مصرية والجزء مش بيقول كده");
    else if (/فصحى|رسمي/.test(text)) missing.push("الجزء بيطلب فصحى والطلب عايز عامية مصرية");
  }
  if (text.length < 40) missing.push("الجزء قصير ومش محدد");
  if (!/(عامية|فصحى|مصري|رسمي|بسيط|ودود|جد).{0,20}(نبرة|كلام|أسلوب)|نبرة|أسلوب/i.test(text)) {
    missing.push("مش محدد النبرة (عامية مصرية ولا فصحى، جادة ولا ودودة)");
  }
  if (!/(جمل|سطر|سطور|كلمة|كلمات|حرف|نقطة|نقاط|عنوان|قائمة|فقرة|فقرات|حقائق|حقائق|أسئلة|عناصر|بالكتير|في حدود|مش أكتر من)/.test(text)) {
    missing.push("مش محدد الشكل أو الطول");
  }
  if (!/(عميل|زبون|الناس|المستخدم|صاحب الشغل|قارئ|القرا|المتابع|السوق)/.test(text)) {
    missing.push("مش محدد مين اللي هيقرا");
  }
  return missing;
}

export function workersOf(team: Team) {
  return team.members.filter((member) => member.role !== "reviewer" && member.role !== "coordinator");
}

export function coordinatorTurns(team: Team, task: string): ChatTurn[] {
  const coordinator = team.members.find((member) => member.role === "coordinator");
  const workers = workersOf(team);

  const system = [
    "إنت اللي بتقسم الشغل في الفريق. مش بتنفذ حاجة بنفسك.",
    coordinator?.personality?.trim() ? `شخصيتك: ${coordinator.personality.trim()}` : "",
    "قسم المهمة على الناس اللي معاك، كل واحد ياخد جزء واحد بس، والجزء يبقى في تخصصه.",
    "ممنوع تاخد جزء لنفسك، وممنوع تسند شغل مكرر أو متداخل.",
    "كل جزء لازم يقول تلات حاجات: مين اللي هيقرا، والنبرة (عامية مصرية ولا فصحى، جادة ولا ودودة)، والشكل أو الطول.",
    "لو مالقيتش اسم للقارئ، اكتب في آخر الجزء: (للعميل المصري). متسيبش الجزء من غير قارئ.",
    "الجزء اللي ميقولش التلاتة دول بيرجع لك مرفوض.",
    "خلي بالك: دي صفحة تعريف بخدمة، مش بوست سوشيال ميديا. متطلبش إيموجي ولا هاشتاج ولا نداءات زي (ابعت لنا).",
    "ممنوع تكتب أي كلام غير الـ JSON.",
  ].filter(Boolean).join("\n");

  const roster = workers
    .map((member) => `- ${member.id} · ${member.name} · ${member.jobLabel ?? ""} · بيعرف: ${member.skills.join(", ") || "مفيش"}`)
    .join("\n");

  const user = [
    `المهمة: ${task}`,
    "",
    "الناس اللي معاك:",
    roster,
    "",
    "رجّع JSON بالشكل ده بالظبط، من غير أي كلام حواليه:",
    '[{"memberId":"<id من القائمة>","job":"<الجزء المطلوب منه بالعامية المصرية، سطر واحد>"}]',
    "",
    "كل واحد في القائمة لازم ياخد جزء، وكل جزء لازم يكون مختلف عن التاني.",
    "",
    "مثال لجزء مرفوض: \"اكتب النص\".",
    "مثال لجزء مقبول: \"اكتب نص صفحة الخدمة للعميل المصري اللي بيدور على أداة شغل: نبرة عامية مصرية بسيطة وجمل قصيرة، ٤ سطور بالكتير، من غير إيموجي ولا نداءات زي ابعت لنا، وقول السعر في الآخر\".",
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** Reads the coordinator's JSON out of whatever wrapping the model put around it. */
export function parsePlan(raw: string): PlannedPart[] {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) throw new TeamPlanError("الخطة مش JSON");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new TeamPlanError("الخطة مش JSON صالح");
  }
  if (!Array.isArray(parsed) || parsed.length === 0) throw new TeamPlanError("الخطة فاضية");
  return parsed.map((item) => {
    const record = item as Record<string, unknown>;
    const memberId = typeof record?.memberId === "string" ? record.memberId.trim() : "";
    const job = typeof record?.job === "string" ? record.job.trim() : "";
    if (!memberId || !job) throw new TeamPlanError("جزء في الخطة ناقص");
    return { memberId, job };
  });
}

/**
 * Checks a division against the team, then turns it into slots. The rules are
 * the same ones a hand-written division has to pass.
 */
export function slotsFromPlan(team: Team, task: string, parts: PlannedPart[]): Slot[] {
  const coordinator = team.members.find((member) => member.role === "coordinator");
  const workers = workersOf(team);
  const byId = new Map(workers.map((member) => [member.id, member]));

  for (const part of parts) {
    if (coordinator && part.memberId === coordinator.id) {
      throw new TeamPlanError("المنسّق حاطط لنفسه شغل، وده مش مسموح");
    }
    if (!byId.has(part.memberId)) {
      throw new TeamPlanError(`الخطة فيها حد مش في الفريق: ${part.memberId}`);
    }
  }

  for (const part of parts) {
    const missing = checkJobBrief(part.job, task);
    if (missing.length > 0) {
      const member = byId.get(part.memberId);
      throw new TeamPlanError(`الجزء بتاع ${member?.name ?? part.memberId} مش محدد: ${missing.join("، ")}`);
    }
  }

  const slots: Slot[] = parts.map((part) => {
    const member = byId.get(part.memberId)!;
    return {
      slotKey: member.jobKey.trim(),
      memberId: member.id,
      job: part.job,
      brief: buildMemberBrief(team, task, member, part.job),
    };
  });

  validateDivision(team, slots);
  return slots;
}

/**
 * One coordinator call, one retry with the reason it was sent back. Two
 * failures stop the run: a team that cannot be divided must not start spending.
 */
export async function divideWithCoordinator(input: {
  team: Team;
  task: string;
  call: ModelCall;
  attempts?: number;
}): Promise<Slot[]> {
  const { team, task, call } = input;
  const attempts = Math.max(1, Math.min(input.attempts ?? 3, 3));
  const coordinator = team.members.find((member) => member.role === "coordinator");
  if (!coordinator) throw new TeamPlanError("مفيش حد مسؤول عن تقسيم الشغل");
  if (!workersOf(team).length) throw new TeamPlanError("مفيش حد في الفريق ينفذ");

  let turns = coordinatorTurns(team, task);
  let lastError = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const reply = await call(turns, { maxTokens: 700, temperature: 0.2 });
    try {
      return slotsFromPlan(team, task, parsePlan(reply.text));
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      turns = [
        ...turns,
        { role: "assistant", content: reply.text },
        {
          role: "user",
          content: [
            `التقسيم ده مرفوض: ${lastError}.`,
            "صلّحه، وخلّي آخر كل جزء فيه: (للعميل المصري، نبرة عامية مصرية، ٥ نقاط مرقّمة).",
            "ابعت JSON صح بنفس الشكل، من غير أي كلام حواليه.",
          ].join(" "),
        },
      ];
    }
  }
  throw new TeamPlanError(`التقسيم فشل بعد ${attempts} محاولات: ${lastError}`);
}

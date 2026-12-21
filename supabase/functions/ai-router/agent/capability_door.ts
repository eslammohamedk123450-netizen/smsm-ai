// supabase/functions/ai-router/agent/capability_door.ts
//
// The door: how a request opens a family of skills by what it means rather than by the words a list
// happens to contain.
//
// Why it exists. On 14 Dec his sentence «عايز أعرف آخر بريد إلكتروني جالي إيه؟ من مين؟» opened no
// mailbox, because the word list knew «بريدي» and «البريد» and not the bare «بريد». The fix that
// shipped added the word, which is a template: the next phrasing, or the same sentence in English,
// fails the same way, and the answer is another word, forever.
//
// So the decision stops being a list and becomes a choice the model makes inside the loop it already
// runs. One tool, `capability.open`, is always on the surface. Its description is the family index
// the plain-chat prompt already carried: one line per family, in his words. The planner reads the
// request, names the family it needs, and the loop puts that family's skills on the surface for the
// next step. No second model call, no new vendor, no new index to keep in sync with the registry:
// the lines come from FAMILY_SUMMARY, and the skills come from the registry itself.
//
// The two rules this module enforces in code, not in a comment:
//   1. The door is the only way to a skill. Nothing reads the message's words to decide what the
//      planner is offered: the surface carries the door, and the family on it arrives because the
//      model asked for it. The word list that used to answer first (`plannerSkillTools`, and the
//      floor `resolveRoute` seeded from the sentence) is gone - with it in place the door was never
//      called at all, because the regex had already put the skill on the surface.
//   2. The door opens a write family, and the card still stops the write. Nothing here marks a write
//      skill as runnable: the skills keep the approval they already carry from the registry
//      (`requiresApproval` on `effect === "write"`), and the loop stops at the card before any
//      executor is reached. A door call is a read: it changes nothing and runs nothing.

import { foldArabicCliticSpelling } from "../../_shared/arabic_normalize.ts";
import type { AgentTool } from "./orchestrator.ts";
import { FAMILY_SUMMARY, doorFamilyNames, familyOfSkill, familySkillIds, familySkillTools, offeredSkillIds } from "./skill_tools.ts";

/** The families a door can open. Re-exported here because the door is the only caller that matters. */
export { doorFamilyNames };

/** The one tool the door is. A name, not a sentence: the loop matches it exactly. */
export const CAPABILITY_DOOR_TOOL = "capability.open";

/**
 * How many families one turn may open through the door.
 *
 * Five, and the number is measured now rather than guessed. It was three, with the reason "a turn that
 * opens six families is a planner guessing" - a judgment, never a number, and the reviewer was right to
 * ask. What the cap protects is the prompt on the step after the last door call.
 *
 * Measured over every namespace the registry carries (not only the ones FAMILY_INDEX_ORDER names), the
 * five largest are github 26 tools, gmail 22, product 16, writing 12, calendar 11 - counted by the id
 * before the dot, which is the same namespace `familySkillIds` opens and the only count that cannot
 * disagree with itself - 87 family tools, so
 * 95 tools on the surface (7 built-ins, the door, 87) and 19,538 characters of planner prompt, against
 * the 203 tools and 26,357 characters every turn carried before the catalog moved behind the door. The
 * worst five-family turn costs 74% of what every turn used to cost, and an ordinary turn costs 6,115
 * characters. A person asking for five things in one message is ordinary use, not a corner case.
 *
 * The first version of this comment named the five largest as github, gmail, writing, calendar, site -
 * the five largest among the families the index lists, which is not the same list, and it left product
 * (16 tools) out of the count entirely. The numbers above are the ones the sentence claims to measure.
 */
export const MAX_DOOR_FAMILIES = 5;

/**
 * The family names a person or a model might answer with that are not the key itself.
 *
 * This is not a router. It parses an answer that has already been given: the tool's own schema sends
 * the key in an enum, so the alias is only reached when a model ignores the enum and answers in
 * Arabic. Keeping it small is the point.
 */
const FAMILY_ALIASES: Record<string, string> = {
  "الإيميل": "gmail",
  "الايميل": "gmail",
  "ايميل": "gmail",
  "إيميل": "gmail",
  "البريد": "gmail",
  "بريد": "gmail",
  "المواعيد": "calendar",
  "google_calendar": "calendar",
  "googlecalendar": "calendar",
  "google_drive": "drive",
  "googledrive": "drive",
  "مواعيد": "calendar",
  "الكالندر": "calendar",
  "الملفات": "drive",
  "درايف": "drive",
  "الكود": "github",
  "جيتهاب": "github",
  "الشركة": "company",
  "شركتي": "company",
  "الخزنة": "vault",
  "خزنة": "vault",
  "الدعوات": "invites",
  "دعوات": "invites",
  "الأهداف": "goals",
  "اهداف": "goals",
  "الملف": "documents",
  "مستند": "documents",
  "الرابط": "reading",
  "الصور": "media",
  "صورة": "media",
  "صوت": "media",
  "الكتابة": "writing",
  "كتابة": "writing",
  "الدراسة": "study",
  "السيرة": "cv",
  "المحتوى": "content",
  "التصميم": "design",
  "الموقع": "site",
  "المونتاج": "montage",
  "المساهمات": "contributions",
};

/** Explicit noun mentions for schema ranking only. Never use the door's inferred families here. */
export function explicitlyMentionedFamilies(text: string): string[] {
  const stripArticle = (word: string) => word.replace(/^ال(?=.{3})/u, "");
  const tokens = (value: string) => foldArabicCliticSpelling(value.toLowerCase())
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const words = tokens(text);
  const haystack = ` ${words.map(stripArticle).join(" ")} `;
  const standalone = new Set(words.flatMap((word) => [stripArticle(word),
    ...(word.startsWith("و") ? [stripArticle(word.slice(1))] : []),
  ]));
  const aliases = {
    ...Object.fromEntries(doorFamilyNames().map((family) => [family, family])),
    ...FAMILY_ALIASES,
    جيميل: "gmail", email: "gmail", inbox: "gmail", mailbox: "gmail",
    تقويم: "calendar", ريبو: "github",
  };
  return [...new Set(Object.entries(aliases).flatMap(([noun, family]) => {
    const alias = tokens(noun).map(stripArticle);
    const named = alias.length === 1 ? standalone.has(alias[0]) : haystack.includes(` ${alias.join(" ")} `);
    return named ? [family] : [];
  }))];
}

/** One line per family, in his words: the same lines the chat prompt shows. */
export function doorIndex(): string {
  return doorFamilyNames().map((key) => `- ${key}: ${FAMILY_SUMMARY[key] ?? ""}`).join("\n");
}

/**
 * The tool the planner is always offered.
 *
 * Its description carries the index, so the model can answer "which family is this" from the same
 * call it is already making. `effect: "read"` is a fact: the door reads no account and changes
 * nothing, and it must never sit behind an approval card of its own.
 */
export function capabilityDoorTool(): AgentTool {
  return {
    name: CAPABILITY_DOOR_TOOL,
    description: [
      "افتح المهارة اللي الطلب محتاجها. الليستة دي كل المهارات اللي النسخة دي تقدر تنفّذها، وكلها معروضة عليك دايمًا.",
      doorIndex(),
      "اختار بالمعنى مش بالكلمة: نفس الطلب بأي صياغة أو بأي لغة بيوصلك لنفس المهارة.",
      "بعد ما تناديها، مهارات عيلتها بتبقى في أدواتك في الخطوة اللي بعدها، وساعتها تنفّذ المهارة نفسها. متقولش إنك عملت حاجة قبل ما المهارة تتنفّذ.",
      "لو الطلب مش محتاج شغل، رد من غير ما تناديها.",
    ].join("\n"),
    effect: "read",
    inputSchema: {
      type: "object",
      properties: {
        skill: {
          type: "string",
          enum: offeredSkillIds(),
          description: "معرّف المهارة زي ما هو مكتوب في الليستة",
        },
      },
      required: ["skill"],
      additionalProperties: false,
    },
    requiresApproval: false,
    available: true,
  };
}

/**
 * The family a door call names, or null when it names nothing this build knows.
 *
 * Null is not an error to throw at the planner: an unknown family is a decision the loop answers with
 * the list of families that exist, so the next step can choose a real one.
 */
export function familyFromDoorInput(input: unknown): string | null {
  const record = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  // The menu names a skill; the surface it opens is that skill's family. «family» is still read so a
  // stored call or a model that answers with the old key keeps working.
  const named = record.skill;
  if (typeof named === "string") {
    const family = familyOfSkill(named);
    if (family) return family;
  }
  const raw = record.family ?? record.capability ?? record.name ?? record.value;
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^["'«»]+|["'«»]+$/g, "");
  if (!cleaned) return null;
  const key = cleaned.toLowerCase().replace(/[\s_-]+/g, "");
  const known = doorFamilyNames();
  const direct = known.find((family) => family.toLowerCase().replace(/[\s_-]+/g, "") === key);
  if (direct) return direct;
  const alias = FAMILY_ALIASES[cleaned] ?? FAMILY_ALIASES[cleaned.replace(/^ال/, "")] ?? null;
  if (alias && known.includes(alias)) return alias;
  // A namespace the index does not list: the registry has skills under it, so the door can open it.
  const namespace = cleaned.toLowerCase();
  return familySkillIds(namespace).length > 0 ? namespace : null;
}

export type RouteSource = "none" | "door";

export interface RouteDecision {
  /** Families the door opened, in the order they were called. */
  door: string[];
  /** What the surface carries. The door's families, and nothing else. */
  offered: string[];
  /** Door calls that named a family this build does not have. Recorded, never fatal. */
  refused: string[];
  /** Door calls dropped because the turn had already opened MAX_DOOR_FAMILIES. */
  dropped: string[];
  source: RouteSource;
}

/**
 * One decision for one turn: what the door opened, and what the surface holds.
 *
 * `text` is still the parameter's first field because every caller passes the turn's sentence and the
 * record of a turn names it; nothing in this function reads it any more. The words are what a person
 * said, not a routing table.
 */
export function resolveRoute(input: { text: string; doorCalls?: readonly string[] }): RouteDecision {
  const door: string[] = [];
  const refused: string[] = [];
  const dropped: string[] = [];
  for (const call of input.doorCalls ?? []) {
    const family = familyFromDoorInput({ family: call }) ?? (doorFamilyNames().includes(String(call)) ? String(call) : null);
    if (!family) {
      refused.push(String(call));
      continue;
    }
    if (door.includes(family)) continue;
    if (door.length >= MAX_DOOR_FAMILIES) {
      dropped.push(family);
      continue;
    }
    door.push(family);
  }
  const offered = [...door];
  const source: RouteSource = door.length > 0 ? "door" : "none";
  return { door, offered, refused, dropped, source };
}

/**
 * The family a decision opens by naming a skill the surface does not carry yet.
 *
 * The door's menu names every skill this build can run, so a model that reads an id there and calls it
 * has already made the decision the door exists to collect. Refusing it makes it spend a step saying
 * the same thing twice, and that is what shipped: measured on v682, eight turns, every turn that called
 * `capability.open` first passed and every turn that named the skill directly failed -
 * `calendar.list_events` on «شوف مواعيدي بكرة» and `task.create` on «فكرني بعد عشر دقايق».
 *
 * So naming a skill is a door call. It opens the same family, through the same function, and the loop
 * re-reads its surface after the decision (orchestrator.ts: `offeredTools = toolsNow()`), so the skill
 * is there on the next look. Nothing is granted that the door would not grant: a metered skill still
 * meets the cost gate at execution, and a write still stops at its card.
 *
 * Null when the name is already on the surface (nothing to open), when it is not a skill this build
 * runs, or when its family is already open.
 */
export interface AutoOpenOutcome {
  /** The family to open, or null when nothing opens. */
  family: string | null;
  /**
   * True when the family could not open because the turn's door budget is spent.
   *
   * It is a different fact from "this is not a skill" and it has to be said, not swallowed: on v682 a
   * named skill opened a family even when the cap was reached, `resolveRoute` dropped it, the surface
   * did not change, and the log still recorded `door_call` for a call that never happened - the same
   * failure the auto-open exists to remove, on the fourth family.
   */
  capped: boolean;
}

export function autoOpenFor(
  decision: RouteDecision,
  toolName: string,
  onSurface: (name: string) => boolean,
): AutoOpenOutcome {
  const named = String(toolName ?? "").trim();
  if (!named || onSurface(named)) return { family: null, capped: false };
  const family = familyFromDoorInput({ skill: named });
  if (!family || decision.door.includes(family)) return { family: null, capped: false };
  if (decision.door.length >= MAX_DOOR_FAMILIES) return { family: null, capped: true };
  return { family, capped: false };
}

/**
 * The families whose skills must be on the surface, in one list, for the loop and for the log.
 *
 * A refused call is answered with this list: the planner asked for a family that does not exist, and
 * the useful reply names the ones that do instead of failing the step.
 */
export function doorRefusalNote(refused: readonly string[]): string {
  return [
    `العيلة "${refused.join("، ")}" مش موجودة.`,
    "العيلات اللي موجودة:",
    doorFamilyNames().join("، "),
    "اختار واحدة منها بالمعنى، أو رد على الشخص من غير شغل لو الطلب مش محتاج أداة.",
  ].join(" ");
}

/** What a successful door call returns to the planner: the tools that are now on the surface. */
export function doorOpenedNote(family: string, toolNames: readonly string[]): string {
  if (toolNames.length === 0) {
    return `العيلة "${family}" مفتوحة، بس مفيش مهارة منها شغالة في النسخة دي. متقولش إنك عملت الشغل؛ قول للشخص إن الحاجة دي مش متاحة دلوقتي.`;
  }
  // «بقت متاحة» was the claim that reached the person as «العيلة اتفتحت ويبقى متاح دلوقتي» on an
  // account with nothing connected (15 Dec). The door knows one thing: the family is on the surface.
  // Whether the account is connected is known only when a skill runs, so the note says that and never
  // says available.
  return [
    `العيلة "${family}" بقت مفتوحة على السطح، وأدواتها: ${toolNames.join("، ")}.`,
    "كونها مفتوحة مش معناها إن الحساب متوصل: التوصل بيتعرف لما المهارة تشتغل. نفّذ المهارة اللي تعمل الطلب في الخطوة اللي بعدها، ومتقولش للشخص إن الحاجة متاحة قبل ما مهارة منها تنجح.",
    "متقولش إنك عملت حاجة قبل ما تتنفّذ.",
  ].join(" ");
}

/** The record of one turn's routing, for the step row and the log line. */
export function routeDecisionRecord(
  decision: RouteDecision,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    door: decision.door,
    offered: decision.offered,
    refused: decision.refused,
    dropped: decision.dropped,
    source: decision.source,
    ...extra,
  };
}

/** The tools a route puts on the surface, on top of whatever the gate already allowed. */
export function doorToolsFor(decision: RouteDecision, blockedNames: ReadonlySet<string> = new Set()): AgentTool[] {
  const tools: AgentTool[] = [];
  const seen = new Set<string>();
  for (const family of decision.door) {
    for (const tool of familySkillTools(family)) {
      if (seen.has(tool.name) || blockedNames.has(tool.name)) continue;
      seen.add(tool.name);
      tools.push(tool);
    }
  }
  return tools;
}

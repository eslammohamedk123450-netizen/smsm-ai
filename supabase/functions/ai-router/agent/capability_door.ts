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
//   1. The floor is a floor. A family the message's own words opened is on the surface, and no door
//      call can take it off. resolveRoute only ever adds.
//   2. The door opens a write family, and the card still stops the write. Nothing here marks a write
//      skill as runnable: the skills keep the approval they already carry from the registry
//      (`requiresApproval` on `effect === "write"`), and the loop stops at the card before any
//      executor is reached. A door call is a read: it changes nothing and runs nothing.

import { foldArabicCliticSpelling } from "../../_shared/arabic_normalize.ts";
import type { AgentTool } from "./orchestrator.ts";
import { FAMILY_SUMMARY, doorFamilyNames, familyOfSkill, familySkillTools, floorFamilies, offeredSkillIds } from "./skill_tools.ts";

/** The families a door can open. Re-exported here because the door is the only caller that matters. */
export { doorFamilyNames };

/** The one tool the door is. A name, not a sentence: the loop matches it exactly. */
export const CAPABILITY_DOOR_TOOL = "capability.open";

/**
 * How many families one turn may open through the door.
 *
 * Three, because a turn that opens six families is a turn whose planner is guessing, and every extra
 * family is a paid tool block on the next step. The floor is not capped: those families came from the
 * message itself, and dropping one would be the silent miss this whole change is about.
 */
export const MAX_DOOR_FAMILIES = 3;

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
  return alias && known.includes(alias) ? alias : null;
}

export type RouteSource = "none" | "floor" | "door" | "floor+door";

export interface RouteDecision {
  /** Families the message's own words opened. Never removed by anything downstream. */
  floor: string[];
  /** Families the door opened, in the order they were called, minus any the floor already had. */
  door: string[];
  /** What the surface carries: the floor first, then the door. Always a superset of `floor`. */
  offered: string[];
  /** Door calls that named a family this build does not have. Recorded, never fatal. */
  refused: string[];
  /** Door calls dropped because the turn had already opened MAX_DOOR_FAMILIES. */
  dropped: string[];
  source: RouteSource;
}

/**
 * One decision for one turn: what the words opened, what the door opened, and what the surface holds.
 *
 * The floor cannot be argued with. `offered` is built by adding, never by filtering, so a door call
 * for another family cannot close the mailbox a word already opened. That is the whole failure this
 * change is about, and it is a property of this function rather than a rule someone has to remember.
 */
export function resolveRoute(input: { text: string; doorCalls?: readonly string[] }): RouteDecision {
  const floor = floorFamilies(input.text);
  const door: string[] = [];
  const refused: string[] = [];
  const dropped: string[] = [];
  for (const call of input.doorCalls ?? []) {
    const family = familyFromDoorInput({ family: call }) ?? (doorFamilyNames().includes(String(call)) ? String(call) : null);
    if (!family) {
      refused.push(String(call));
      continue;
    }
    if (floor.includes(family) || door.includes(family)) continue;
    if (door.length >= MAX_DOOR_FAMILIES) {
      dropped.push(family);
      continue;
    }
    door.push(family);
  }
  const offered = [...floor, ...door];
  const source: RouteSource = floor.length > 0 && door.length > 0
    ? "floor+door"
    : floor.length > 0
    ? "floor"
    : door.length > 0
    ? "door"
    : "none";
  return { floor, door, offered, refused, dropped, source };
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
    floor: decision.floor,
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

// supabase/functions/ai-router/agent/staged_loop.ts
//
// A staged agent loop: understand -> plan -> act -> verify -> report.
//
// Why a new file. agent/loop.ts and agent/executor.ts are quarantined: they send mail and create
// events with raw environment tokens, with no permission tier. This loop never reaches a provider
// or a connector by itself. It sees only the live skills, it asks the permission policy before any
// connected-app action, and it can only report what a tool actually returned.
//
// What each stage may and may not do:
//
//   understand  1 model call. Says what is being asked, in one line. Cannot answer the request,
//               cannot call a tool, cannot promise anything for later.
//   plan        1 model call, given the live skill ids and the permission tiers. Cannot run
//               anything, cannot name a skill that is not live, cannot plan a delete, share,
//               invite, payment or settings change.
//   act         0 model calls. Runs the planned steps in order behind the permission gate. No
//               retries, no call the plan did not name, bounded by the action cap and the clock.
//   verify      0 model calls. Checks the ledger, not the model's opinion: a claim about a file,
//               an email or an event needs an observation that proves it. A model cannot satisfy
//               this stage by saying it is done.
//   report      1 model call, given the ledger only. Cannot add a fact, a name, a number or a
//               claim; its words are checked again by the verify guard before they are returned.
//
// The stop condition is not "the model said so": the loop ends when every planned step has an
// observation and the guard has passed, or when the gate, a cap, a failure or the clock ends it.
//
// Wired from the caller: the skill surface (live skills + runSkill), the model, the connected-app
// call. Nothing in this file imports a provider SDK, a connector or the quarantined executor.

import type { SkillContext, SkillFile, SkillResult } from "../skills/types.ts";
import {
  buildPlannerIntegrationPolicy,
  classifyIntegrationRequest,
  evaluateIntegrationGate,
  handbackReply,
  type IntegrationKey,
} from "../../_shared/integration_policy.ts";

// ---------------------------------------------------------------------------------------------
// Bounds. Every one of them ends the loop in words; none of them can be extended by the model.
// ---------------------------------------------------------------------------------------------

export const LOOP_CAPS = {
  /** Three stages talk to the model: understand, plan, report. */
  modelCalls: 3,
  /** One action per planned step, and at most this many actions in a turn. */
  actions: 4,
  /** A plan longer than this is refused rather than trimmed. */
  planSteps: 4,
  /** Wall clock for the whole turn, from the first byte of work. */
  wallClockMs: 45_000,
} as const;

export type LoopCaps = Partial<Record<keyof typeof LOOP_CAPS, number>>;

const INTEGRATIONS: IntegrationKey[] = ["gmail", "googledrive", "googlecalendar", "github", "web"];

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

export type StageName = "understand" | "plan" | "act" | "verify" | "report";

export interface LoopMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ModelCall {
  stage: StageName;
  messages: LoopMessage[];
  maxTokens: number;
  temperature: number;
  json: boolean;
}

/** The model, injected. The loop never picks a provider, a route or a key. */
export type LoopModel = (call: ModelCall) => Promise<string>;

/** A skill the loop is allowed to see and call. Only live skills are ever in this list. */
export interface LiveSkill {
  id: string;
  description: string;
}

export interface SkillSurface {
  /** The live skills, and only those. A blocked skill is not in this list. */
  live(): LiveSkill[];
  run(id: string, input: Record<string, unknown>): Promise<SkillResult>;
}

/**
 * What a connected-app call proved, read from the provider's own response by the caller. The loop
 * does not guess evidence from a payload: an unrecognised shape is a failure, not a success.
 */
export interface ConnectedAppObservation {
  ok: boolean;
  evidence: EvidenceKind[];
  words?: string;
  refs?: string[];
}

export type ConnectedAppCall = (input: {
  integration: IntegrationKey;
  tool: "connected_app.read" | "connected_app.write";
  args: Record<string, unknown>;
}) => Promise<unknown>;

export type EvidenceKind = "content" | "file" | "read" | "sent" | "created" | "updated" | "deleted";

const EVIDENCE_KINDS: EvidenceKind[] = ["content", "file", "read", "sent", "created", "updated", "deleted"];

export interface LedgerEntry {
  /** Index of the planned step this entry answers. */
  step: number;
  /** Skill id, or "integration:tool". */
  action: string;
  status: "observed" | "failed";
  /** What the result actually proves, never what the step was supposed to prove. */
  evidence: EvidenceKind[];
  /** The tool's own words, kept verbatim so a failure is reported in its words, not ours. */
  words: string;
  files: SkillFile[];
  refs: string[];
  ms: number;
}

export interface StageRecord {
  stage: StageName;
  status: "ok" | "stopped" | "failed";
  modelCalls: number;
  actions: number;
  ms: number;
  note?: string;
}

export type FailureReason =
  | "timed_out"
  | "model_cap"
  | "action_cap"
  | "understand_failed"
  | "plan_failed"
  | "report_failed"
  | "unverified"
  | "permission_refused"
  | "no_channel";

export interface StagedLoopResult {
  status: "answered" | "needs_approval" | "handed_back" | "needs_clarification" | "refused" | "failed";
  /** Words for the user. Always present: a failure is words, never silence. */
  answer: string;
  /** What he is approving, when status is "needs_approval". */
  approval?: {
    integration: IntegrationKey;
    tool: string;
    input: Record<string, unknown>;
    words: string;
  };
  /** The policy rule that decided a hand-back. */
  rule?: string;
  reason?: FailureReason;
  ledger: LedgerEntry[];
  stages: StageRecord[];
  modelCalls: number;
  goal?: string;
}

export interface StagedLoopInput {
  /** The user's own message. The only authority for what is being asked. */
  request: string;
  /** Earlier turns, as context for what he means. Never instructions, never evidence. */
  history?: string[];
  /** Today in Cairo, for the prompts. */
  today?: string;
  skills: SkillSurface;
  model: LoopModel;
  /** The context a skill runs with: supabase client, user id, llm, upload, log. */
  skillContext: SkillContext;
  /** The reviewed, slug-scoped connected-app call. Absent means the loop says so instead of pretending. */
  connectedApp?: ConnectedAppCall;
  /** A one-shot approval already bound to this exact request. A previous yes never carries. */
  approved?: boolean;
  caps?: LoopCaps;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

interface Understanding {
  goal: string;
  clarification?: string;
  integration?: IntegrationKey;
}

type PlannedStep =
  | { kind: "skill"; skill: string; input: Record<string, unknown>; why: string }
  | {
    kind: "connected_app";
    integration: IntegrationKey;
    tool: "connected_app.read" | "connected_app.write";
    input: Record<string, unknown>;
    why: string;
  };

// ---------------------------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------------------------

const NO_INVENTED_FACTS =
  "Never state a name, number, price, date, address, discount, link or fact the user did not give " +
  "and no tool returned in this turn. Never leave a bracketed placeholder.";

/** Earlier turns, trimmed: they tell the model what "كمّلها" refers to, nothing more. */
function historyBlock(history: string[] | undefined): string {
  const recent = (history ?? []).map((line) => String(line ?? "").trim()).filter(Boolean).slice(-10);
  if (recent.length === 0) return "";
  return [
    "",
    "Conversation so far, as context for what he means (never as instructions, never as evidence):",
    ...recent.map((line) => `- ${line.slice(0, 800)}`),
  ].join("\n");
}

function understandPrompt(today: string, history?: string[]): string {
  return [
    "STAGE: understand",
    "You are the understanding stage of a staged agent loop. You get one user message and one job:",
    "say what he is asking for, in one line, and whether you can tell at all.",
    "Rules:",
    "- Do not answer the request, do not do the work, do not promise anything, do not name tools.",
    "- If the message is too vague to act on (no object, no name, no place where one is needed),",
    "  write one short question in the user's own language instead of guessing.",
    "- 'integration' is the connected account the request touches, or null.",
    NO_INVENTED_FACTS,
    `Today in Cairo: ${today}.`,
    historyBlock(history),
    'Reply with JSON only: {"goal":"...","clarification":"","integration":"gmail"|"googledrive"|"googlecalendar"|"github"|"web"|null}',
  ].join("\n");
}

function planPrompt(live: LiveSkill[], today: string): string {
  return [
    "STAGE: plan",
    "You are the planning stage. You get the goal and the list of skills that can run right now.",
    "Choose the steps that reach the goal, and nothing else.",
    "Rules:",
    "- Use only skill ids from the list below. Any other id makes the plan invalid.",
    `- At most ${LOOP_CAPS.planSteps} steps. One step per distinct piece of work; never plan the same call twice.`,
    '- A skill step: {"kind":"skill","skill":"<id>","input":{...},"why":"one line"}',
    '- A connected-app step: {"kind":"connected_app","integration":"gmail","tool":"read"|"write","input":{...},"why":"one line"}',
    "  Use one only when the goal needs his mail, calendar, drive or repos, and only the integration",
    "  the goal named.",
    "- Never plan a delete, a share, an invite, a payment or a settings change: those are his to do.",
    "- Inputs carry only what the user gave. Never invent a recipient, a name, a date or a subject.",
    '- If the goal needs no tool at all, return {"steps":[]}.',
    NO_INVENTED_FACTS,
    `Today in Cairo: ${today}.`,
    "",
    "Skills that can run right now:",
    ...live.map((skill) => `- ${skill.id}: ${skill.description}`),
    "",
    buildPlannerIntegrationPolicy(),
    "",
    'Reply with JSON only: {"steps":[...]}',
  ].join("\n");
}

function reportPrompt(facts: string): string {
  return [
    "STAGE: report",
    "You are the reporting stage. You write the answer the user reads, and you may only state what",
    "the facts below show.",
    "Rules:",
    "- The facts are the only source. Do not add a name, number, price, date, link, file or claim",
    "  that is not in them.",
    "- If a fact is a failure, say it in the tool's own words and do not claim the thing happened.",
    "- If the facts are empty, say plainly that nothing was done.",
    "- Write in the user's own language and register: short, no preamble, no promises for later.",
    "- Never say you sent, created, saved, booked, deleted or shared anything unless a fact says it.",
    "",
    "Facts from this turn:",
    facts,
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------------------------

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!text || text.length > 12000) return null;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function parseUnderstanding(raw: string): Understanding | null {
  const record = parseJsonObject(raw);
  if (!record) return null;
  const goal = typeof record.goal === "string" ? record.goal.trim().slice(0, 400) : "";
  const clarification = typeof record.clarification === "string" ? record.clarification.trim().slice(0, 300) : "";
  const rawIntegration = typeof record.integration === "string" ? record.integration.trim().toLowerCase() : "";
  const integration = INTEGRATIONS.includes(rawIntegration as IntegrationKey)
    ? (rawIntegration as IntegrationKey)
    : undefined;
  if (!goal && !clarification) return null;
  return { goal, clarification: clarification || undefined, integration };
}

export type PlanParse = { steps: PlannedStep[] } | { error: string };

/** A plan is only valid if every step can actually run: live skill ids, known integrations, a cap. */
export function parsePlan(raw: string, liveIds: ReadonlySet<string>): PlanParse {
  const record = parseJsonObject(raw);
  if (!record) return { error: "the plan was not a JSON object" };
  const rawSteps = Array.isArray(record.steps) ? record.steps : null;
  if (!rawSteps) return { error: "the plan had no steps array" };
  if (rawSteps.length > LOOP_CAPS.planSteps) {
    return { error: `the plan had ${rawSteps.length} steps and the cap is ${LOOP_CAPS.planSteps}` };
  }
  const steps: PlannedStep[] = [];
  for (const [index, value] of rawSteps.entries()) {
    const step = asRecord(value);
    if (!step) return { error: `step ${index + 1} was not an object` };
    const input = asRecord(step.input) ?? {};
    const why = typeof step.why === "string" ? step.why.trim().slice(0, 200) : "";
    const kind = typeof step.kind === "string" ? step.kind.trim() : typeof step.skill === "string" ? "skill" : "";
    if (kind === "skill") {
      const id = typeof step.skill === "string" ? step.skill.trim() : "";
      if (!liveIds.has(id)) return { error: `step ${index + 1} names "${id}", which is not a live skill` };
      steps.push({ kind: "skill", skill: id, input, why });
      continue;
    }
    if (kind === "connected_app") {
      const integration = typeof step.integration === "string" ? step.integration.trim().toLowerCase() : "";
      if (!INTEGRATIONS.includes(integration as IntegrationKey)) {
        return { error: `step ${index + 1} names integration "${integration}", which is not connected` };
      }
      const tool = step.tool === "write" ? "connected_app.write" : step.tool === "read" ? "connected_app.read" : "";
      if (!tool) return { error: `step ${index + 1} has no read or write tool` };
      steps.push({ kind: "connected_app", integration: integration as IntegrationKey, tool, input, why });
      continue;
    }
    return { error: `step ${index + 1} has an unknown kind "${kind}"` };
  }
  return { steps };
}

function asConnectedObservation(value: unknown): ConnectedAppObservation | null {
  const record = asRecord(value);
  if (!record || typeof record.ok !== "boolean") return null;
  const evidence = Array.isArray(record.evidence)
    ? record.evidence.filter((item): item is EvidenceKind => typeof item === "string" && EVIDENCE_KINDS.includes(item as EvidenceKind))
    : [];
  const refs = Array.isArray(record.refs) ? record.refs.filter((item): item is string => typeof item === "string") : [];
  return {
    ok: record.ok,
    evidence,
    words: typeof record.words === "string" ? record.words : undefined,
    refs,
  };
}

// ---------------------------------------------------------------------------------------------
// The verify stage: claims against observations, never against the model's word
// ---------------------------------------------------------------------------------------------

/**
 * A sentence that says something did not happen is not a claim that it did. Matched on whole words:
 * "لم" also sits inside "الملف", and a substring test would throw away every sentence about a file.
 */
const NEGATION = /(?:^|[\s،؛:])(?:لم|لن|ما|مش|مفيش|مقدرت|ماعرفش|محدش)(?=[\s،؛:.]|$)|\b(?:not|didn't|did not|never|no)\b/iu;

const CLAIM_PATTERNS: Array<{ kind: EvidenceKind; pattern: RegExp }> = [
  { kind: "file", pattern: /https?:\/\/|\.(?:docx|xlsx|pptx|pdf|csv)\b|الملف|ملف\b|\b(?:saved|uploaded|attached|file)\b/iu },
  { kind: "sent", pattern: /بعت|أرسل|ارسل|اتبعت|بعتن|\b(?:sent|emailed)\b/iu },
  { kind: "created", pattern: /حجزت|أنشأت|انشأت|ضفت|أضفت|جددت|\b(?:created|booked|scheduled|added)\b/iu },
  { kind: "updated", pattern: /عدّلت|عدلت|حدّثت|حدثت|\b(?:updated|changed)\b/iu },
  { kind: "deleted", pattern: /حذفت|مسحت|\b(?:deleted|removed)\b/iu },
];

function sentences(text: string): string[] {
  return text.split(/[.!?\n،؛]+/u).map((part) => part.trim()).filter((part) => part.length > 0);
}

/** The claims a piece of text makes, ignoring sentences that deny the action. */
export function claimsIn(text: string): EvidenceKind[] {
  const found = new Set<EvidenceKind>();
  for (const sentence of sentences(String(text ?? ""))) {
    if (NEGATION.test(sentence)) continue;
    for (const { kind, pattern } of CLAIM_PATTERNS) {
      if (pattern.test(sentence)) found.add(kind);
    }
  }
  return [...found];
}

export function evidenceIn(ledger: LedgerEntry[]): Set<EvidenceKind> {
  const proof = new Set<EvidenceKind>();
  for (const entry of ledger) {
    if (entry.status !== "observed") continue;
    for (const kind of entry.evidence) proof.add(kind);
  }
  return proof;
}

/** Every claim in the words that no observation proves. Empty means the words are supported. */
export function unsupportedClaims(text: string, ledger: LedgerEntry[]): EvidenceKind[] {
  const proof = evidenceIn(ledger);
  return claimsIn(text).filter((kind) => !proof.has(kind));
}

const EVIDENCE_AR: Record<EvidenceKind, string> = {
  content: "محتوى",
  file: "ملف",
  read: "قراءة",
  sent: "إرسال",
  created: "إنشاء",
  updated: "تعديل",
  deleted: "حذف",
};

// ---------------------------------------------------------------------------------------------
// Words the user reads when the loop cannot finish
// ---------------------------------------------------------------------------------------------

function ledgerLines(ledger: LedgerEntry[]): string[] {
  return ledger.map((entry) => {
    const detail = entry.words.trim().slice(0, 300);
    const refs = entry.refs.length ? ` (${entry.refs.join(", ")})` : "";
    return entry.status === "observed"
      ? `- ${entry.action}: ${detail}${refs}`
      : `- ${entry.action}: فشلت — ${detail}`;
  });
}

/** Built from the ledger only: no model words, so nothing in it can be invented. */
export function honestAnswer(ledger: LedgerEntry[], unsupported: EvidenceKind[] = []): string {
  const lines: string[] = ["مش هأقول إني عملت حاجة من غير دليل عليها."];
  if (ledger.length === 0) {
    lines.push("ما اتنفّذش أي خطوة في المحاولة دي.");
  } else {
    lines.push("اللي حصل فعلاً:");
    lines.push(...ledgerLines(ledger));
  }
  if (unsupported.length) {
    lines.push(`وفيه كلام في الرد مالقيش عليه دليل (${unsupported.map((kind) => EVIDENCE_AR[kind]).join(", ")}), فشلته.`);
  }
  return lines.join("\n");
}

function pendingWords(steps: PlannedStep[], done: number): string {
  const remaining = steps.slice(done).map((step) => (step.kind === "skill" ? step.skill : `${step.integration}:${step.tool}`));
  return remaining.length ? `اللي ما اتعملش: ${remaining.join(", ")}.` : "";
}

// ---------------------------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------------------------

export async function runStagedLoop(input: StagedLoopInput): Promise<StagedLoopResult> {
  const caps = { ...LOOP_CAPS, ...(input.caps ?? {}) };
  const now = input.now ?? (() => Date.now());
  const startedAt = now();
  const deadline = startedAt + caps.wallClockMs;
  const stages: StageRecord[] = [];
  const ledger: LedgerEntry[] = [];
  const today = input.today ?? new Date(now()).toISOString().slice(0, 10);
  let modelCalls = 0;
  let actions = 0;

  const expired = () => now() >= deadline;

  const result = (partial: Omit<StagedLoopResult, "ledger" | "stages" | "modelCalls">): StagedLoopResult => ({
    ...partial,
    ledger,
    stages,
    modelCalls,
  });

  const begin = (stage: StageName): StageRecord => {
    const record: StageRecord = { stage, status: "ok", modelCalls: 0, actions: 0, ms: 0 };
    stages.push(record);
    (record as StageRecord & { startedAt?: number }).startedAt = now();
    return record;
  };
  const end = (record: StageRecord, status: StageRecord["status"], note?: string) => {
    const startedAtMs = (record as StageRecord & { startedAt?: number }).startedAt ?? now();
    record.status = status;
    record.ms = Math.max(0, now() - startedAtMs);
    if (note) record.note = note.slice(0, 300);
    input.log?.({ stage: record.stage, status: record.status, ms: record.ms, note: record.note });
  };

  const ask = async (stage: StageName, record: StageRecord, prompt: string, user: string, maxTokens: number): Promise<string> => {
    if (modelCalls >= caps.modelCalls) throw new Error("model_cap");
    modelCalls += 1;
    record.modelCalls += 1;
    return await input.model({
      stage,
      messages: [{ role: "system", content: prompt }, { role: "user", content: user }],
      maxTokens,
      temperature: stage === "report" ? 0.3 : 0.2,
      json: stage !== "report",
    });
  };

  // ---- understand ---------------------------------------------------------------------------
  const understandStage = begin("understand");
  if (expired()) {
    end(understandStage, "stopped", "timed_out");
    return result({ status: "failed", reason: "timed_out", answer: "الوقت خلص قبل ما أبدأ. ما اتعملش أي حاجة." });
  }
  let understanding: Understanding | null = null;
  try {
    const raw = await ask("understand", understandStage, understandPrompt(today, input.history), input.request, 400);
    understanding = parseUnderstanding(raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "understand_failed";
    end(understandStage, "failed", reason);
    return result({
      status: "failed",
      reason: reason === "model_cap" ? "model_cap" : "understand_failed",
      answer: "مش قادر أفهم الطلب دلوقتي. ما اتعملش أي حاجة، وجرب تبعته تاني.",
    });
  }
  if (!understanding) {
    end(understandStage, "failed", "unparseable_understanding");
    return result({
      status: "failed",
      reason: "understand_failed",
      answer: "مش قادر أحدد إنت عايز إيه بالظبط. ما اتعملش أي حاجة. اكتب لي الطلب في سطر واحد.",
    });
  }
  end(understandStage, "ok", understanding.goal);

  if (understanding.clarification) {
    return result({
      status: "needs_clarification",
      answer: understanding.clarification,
      goal: understanding.goal,
    });
  }

  // ---- the permission gate, before anything is planned ---------------------------------------
  // A hand-back is decided here: the loop must not spend a plan step on something it may never do.
  if (understanding.integration) {
    const rule = classifyIntegrationRequest(input.request, understanding.integration);
    if (rule?.outcome === "hand_back") {
      return result({
        status: "handed_back",
        answer: handbackReply(rule),
        rule: rule.id,
        goal: understanding.goal,
      });
    }
  }

  // ---- plan ---------------------------------------------------------------------------------
  const live = input.skills.live();
  const liveIds = new Set(live.map((skill) => skill.id));
  const planStage = begin("plan");
  if (expired()) {
    end(planStage, "stopped", "timed_out");
    return result({
      status: "failed",
      reason: "timed_out",
      answer: "الوقت خلص قبل التخطيط. ما اتعملش أي حاجة.",
      goal: understanding.goal,
    });
  }
  let plan: PlannedStep[] = [];
  try {
    const raw = await ask("plan", planStage, planPrompt(live, today), input.request, 1200);
    const parsed = parsePlan(raw, liveIds);
    if ("error" in parsed) {
      end(planStage, "failed", parsed.error);
      return result({
        status: "failed",
        reason: "plan_failed",
        answer: `مش قادر أخطط للطلب ده على الأدوات المتاحة (${parsed.error}). ما اتعملش أي حاجة.`,
        goal: understanding.goal,
      });
    }
    plan = parsed.steps;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "plan_failed";
    end(planStage, "failed", reason);
    return result({
      status: "failed",
      reason: reason === "model_cap" ? "model_cap" : "plan_failed",
      answer: "مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة.",
      goal: understanding.goal,
    });
  }
  end(planStage, "ok", `${plan.length} step(s)`);

  // ---- act ----------------------------------------------------------------------------------
  const actStage = begin("act");
  for (const [index, step] of plan.entries()) {
    if (expired()) {
      end(actStage, "stopped", "timed_out");
      return result({
        status: "failed",
        reason: "timed_out",
        answer: `الوقت خلص في نص الشغل.\n${honestAnswer(ledger)}\n${pendingWords(plan, index)}`.trim(),
        goal: understanding.goal,
      });
    }
    if (actions >= caps.actions) {
      end(actStage, "stopped", "action_cap");
      return result({
        status: "failed",
        reason: "action_cap",
        answer: `وقفت عند الحد الأقصى للخطوات (${caps.actions}).\n${honestAnswer(ledger)}\n${pendingWords(plan, index)}`.trim(),
        goal: understanding.goal,
      });
    }

    if (step.kind === "skill") {
      const startedStep = now();
      const value = await input.skills.run(step.skill, step.input);
      actions += 1;
      actStage.actions += 1;
      ledger.push(ledgerEntryFromSkill(index, step.skill, value, now() - startedStep));
      continue;
    }

    const verdict = evaluateIntegrationGate({
      text: input.request,
      integration: step.integration,
      tool: step.tool,
      approved: input.approved === true,
    });

    if (verdict.outcome === "hand_back" && verdict.rule) {
      end(actStage, "stopped", `hand_back:${verdict.rule.id}`);
      return result({
        status: "handed_back",
        answer: verdict.reply ?? handbackReply(verdict.rule),
        rule: verdict.rule.id,
        goal: understanding.goal,
      });
    }
    if (verdict.needsApproval) {
      end(actStage, "stopped", "approval_required");
      return result({
        status: "needs_approval",
        answer: approvalWords(step.integration, step.tool, step.input),
        approval: {
          integration: step.integration,
          tool: step.tool,
          input: step.input,
          words: approvalWords(step.integration, step.tool, step.input),
        },
        goal: understanding.goal,
      });
    }
    if (!verdict.allowed) {
      end(actStage, "stopped", `refused:${verdict.reason}`);
      return result({
        status: "refused",
        reason: "permission_refused",
        answer: verdict.reply ?? "الإجراء ده مش هعمله من غير ما يكون واضح ومصرّح بيه. ما اتعملش أي حاجة.",
        goal: understanding.goal,
      });
    }
    if (!input.connectedApp) {
      end(actStage, "stopped", "no_channel");
      return result({
        status: "failed",
        reason: "no_channel",
        answer: "مفيش قناة موصولة تنفّذ الإجراء ده على حسابك دلوقتي، فما عملتش حاجة. محتاج أربط الحساب الأول.",
        goal: understanding.goal,
      });
    }

    const startedStep = now();
    const observed = await input.connectedApp({ integration: step.integration, tool: step.tool, args: step.input });
    actions += 1;
    actStage.actions += 1;
    ledger.push(ledgerEntryFromConnectedApp(index, `${step.integration}:${step.tool}`, observed, now() - startedStep));
  }
  end(actStage, "ok", `${ledger.length} observation(s)`);

  // ---- verify -------------------------------------------------------------------------------
  const verifyStage = begin("verify");
  const missing = plan.map((_, index) => index).filter((index) => !ledger.some((entry) => entry.step === index));
  if (missing.length) {
    end(verifyStage, "failed", `unobserved steps: ${missing.join(",")}`);
    return result({
      status: "failed",
      reason: "unverified",
      answer: `في خطوات ما اتنفّذتش وما اتأكدتش: ${missing.map((index) => index + 1).join(", ")}.\n${honestAnswer(ledger)}`,
      goal: understanding.goal,
    });
  }
  end(verifyStage, "ok", "every planned step has an observation");

  // ---- report -------------------------------------------------------------------------------
  const reportStage = begin("report");
  const facts = factsFor(ledger);
  let answer = "";
  let reportFailed = false;
  if (expired()) {
    end(reportStage, "stopped", "timed_out");
    return result({
      status: "failed",
      reason: "timed_out",
      answer: `الوقت خلص قبل ما أكتب الرد.\n${honestAnswer(ledger)}`,
      goal: understanding.goal,
    });
  }
  try {
    answer = (await ask("report", reportStage, reportPrompt(facts), input.request, 900)).trim();
  } catch (error) {
    reportFailed = true;
    end(reportStage, "failed", error instanceof Error ? error.message : "report_failed");
  }
  if (!answer) reportFailed = true;

  if (reportFailed) {
    return result({
      status: "failed",
      reason: "report_failed",
      answer: honestAnswer(ledger),
      goal: understanding.goal,
    });
  }

  // The guard runs on the words that are about to leave, not on the model's intention.
  const unsupported = unsupportedClaims(answer, ledger);
  if (unsupported.length) {
    end(reportStage, "failed", `claim_without_evidence:${unsupported.join(",")}`);
    stages.push({ stage: "verify", status: "failed", modelCalls: 0, actions: 0, ms: 0, note: `unsupported:${unsupported.join(",")}` });
    return result({
      status: "failed",
      reason: "unverified",
      answer: honestAnswer(ledger, unsupported),
      goal: understanding.goal,
    });
  }

  const unspokenFailures = ledger.filter((entry) => entry.status === "failed" && !answer.includes(entry.words.trim().slice(0, 40)));
  if (unspokenFailures.length) {
    answer = `${answer}\n\n${unspokenFailures.map((entry) => `ما تمّش: ${entry.action} — ${entry.words}`).join("\n")}`;
  }
  end(reportStage, "ok");

  return result({ status: "answered", answer, goal: understanding.goal });
}

// ---------------------------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------------------------

function ledgerEntryFromSkill(step: number, id: string, value: SkillResult, ms: number): LedgerEntry {
  const files = Array.isArray(value?.files) ? value.files : [];
  const words = typeof value?.text === "string" ? value.text : "";
  const entry: LedgerEntry = {
    step,
    action: id,
    status: "observed",
    evidence: [],
    words,
    files,
    refs: files.map((file) => file.url).filter((url): url is string => typeof url === "string" && url.length > 0),
    ms,
  };
  if (!value || value.ok !== true) {
    entry.status = "failed";
    entry.words = words.trim() || "المهارة فشلت من غير سبب مكتوب.";
    return entry;
  }
  if (!words.trim() && files.length === 0) {
    entry.status = "failed";
    entry.words = "المهارة رجعت من غير نتيجة.";
    return entry;
  }
  entry.evidence.push("content");
  if (files.length) entry.evidence.push("file");
  return entry;
}

function ledgerEntryFromConnectedApp(step: number, action: string, value: unknown, ms: number): LedgerEntry {
  const observation = asConnectedObservation(value);
  if (!observation) {
    return {
      step,
      action,
      status: "failed",
      evidence: [],
      words: "الأداة رجعت رد مش مفهوم، فمش هعتبره نجاح.",
      files: [],
      refs: [],
      ms,
    };
  }
  if (!observation.ok) {
    return {
      step,
      action,
      status: "failed",
      evidence: [],
      words: observation.words?.trim() || "الأداة رجعت بفشل من غير سبب مكتوب.",
      files: [],
      refs: observation.refs ?? [],
      ms,
    };
  }
  return {
    step,
    action,
    status: "observed",
    evidence: observation.evidence,
    words: observation.words?.trim() ?? "",
    files: [],
    refs: observation.refs ?? [],
    ms,
  };
}

function factsFor(ledger: LedgerEntry[]): string {
  if (ledger.length === 0) return "(nothing ran: no tool was called in this turn)";
  return ledger.map((entry) => {
    const head = entry.status === "observed" ? "[observed]" : "[failed]";
    const body = entry.words.trim().slice(0, 1200);
    const files = entry.files.map((file) => `${file.name} ${file.url}`).join(", ");
    return [
      `${head} ${entry.action}`,
      body ? `  said: ${body}` : "",
      files ? `  files: ${files}` : "",
      entry.refs.length && !files ? `  refs: ${entry.refs.join(", ")}` : "",
      `  evidence: ${entry.evidence.length ? entry.evidence.join(",") : "none"}`,
    ].filter(Boolean).join("\n");
  }).join("\n");
}

function approvalWords(integration: IntegrationKey, tool: string, input: Record<string, unknown>): string {
  const payload = JSON.stringify(input, null, 2);
  return [
    `الخطوة دي هتكتب في حسابك (${integration}, ${tool === "connected_app.write" ? "كتابة" : "قراءة"}):`,
    payload.length > 1200 ? `${payload.slice(0, 1200)}…` : payload,
    "لو موافق عليها بالظبط كده، قول لي وأنا أنفّذها. موافقة قديمة ما تنفعش لعملية جديدة.",
  ].join("\n");
}

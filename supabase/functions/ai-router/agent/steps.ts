// supabase/functions/ai-router/agent/steps.ts
//
// The step stream: what the person sees while the agent works. Every stage emits small structured
// events here, and the screen shows them collapsed, one short plain line per step, expandable to the
// detail. The shape is deliberately small and stable, because the screen, the tests and every stage
// read the same thing.
//
// Three rules, and they are the whole design:
//   1. Collapsed by default. `forUi()` returns the short line only. The technical name of a tool, a
//      path or an id lives in `detail`, and only inside an expanded step.
//   2. The line is human. It says what the agent is doing ("بيدور في ملفاتك"), not which function it
//      called. A line that carries a tool id is stripped; a line that is only a tool id is refused,
//      so the stage has to write words a person can read.
//   3. No secret ever reaches the event. Redaction happens at emit time, on the way in, never on the
//      way out and never in the screen. A leak here is worse than showing nothing.
//
// What a step may contain: a stage, a status, a short plain line, the turn-relative time, and - only
// when expanded - a tool name, a few numbers, and one short note the family already returned.
// What it may never contain: tokens, keys, passwords, auth headers, cookies, whole payloads, another
// person's private content, the model's hidden reasoning, or anything the person did not ask to see.

export type StepStage =
  | "thinking"
  | "organising"
  | "planning"
  | "acting"
  | "reviewing"
  | "coordinating"
  | "reporting";

export type StepStatus = "started" | "done" | "stopped" | "failed";

/** Only shown when the person opens the step. Filtered before it is stored, not before it renders. */
export interface StepDetail {
  /** The skill or tool as the platform names it, e.g. `gmail.search`. */
  tool?: string;
  /** Counts, sizes, durations: numbers, not prose. */
  metrics?: Record<string, number>;
  /** One short sentence the family returned, already redacted. */
  note?: string;
}

export interface StepEvent {
  /** Stable per turn, so the screen can key on it and expand the right row. */
  id: string;
  stage: StepStage;
  /** Plain language, one line, at most `STEP_LIMITS.line` characters. */
  line: string;
  status: StepStatus;
  /** Milliseconds since the turn started. */
  at: number;
  detail?: StepDetail;
}

/** What the collapsed list carries. No detail, by construction. */
export type StepRow = Omit<StepEvent, "detail">;

export const STEP_LIMITS = {
  /** One line on screen. */
  line: 120,
  /** A turn that needs more than this is not a turn any more. */
  events: 40,
  /** The note inside a detail. */
  note: 400,
  /** Numbers per detail. */
  metrics: 6,
};

const MASK = "[محجوب]";

/**
 * Credential shapes that are removed wherever they appear. Deliberately broad: a false positive
 * costs a masked word, a false negative costs the user's account.
 */
const SECRET_PATTERNS: RegExp[] = [
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/gu,
  /\bgh[pousr]_[A-Za-z0-9]{8,}/gu,
  /\bxox[abprs]-[A-Za-z0-9-]{8,}/gu,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/giu,
  /\beyJ[A-Za-z0-9._-]{16,}/gu,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gu,
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|authorization|cookie)\b\s*[:=]\s*\S+/giu,
  /\b[0-9a-f]{32,}\b/giu,
  /\b[A-Za-z0-9+/]{40,}={0,2}\b/gu,
];

/** A tool id, a slug, or a URL: technical tokens that belong in `detail`, never in the line. */
const TECHNICAL_IN_LINE: RegExp[] = [
  /\b[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\b/giu,
  /\bcomposio\b/giu,
  /\bhttps?:\/\/\S+/giu,
  /\b[A-Z]{2,}_[A-Z0-9_]{3,}\b/gu,
];

/** Anything shaped like a credential is replaced before the event exists. */
export function redact(text: string, secrets: string[] = []): string {
  let out = String(text ?? "");
  for (const secret of secrets) {
    const value = String(secret ?? "");
    if (value.length >= 6) out = out.split(value).join(MASK);
  }
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, MASK);
  return out;
}

function clip(text: string, limit: number): string {
  const value = String(text ?? "").replace(/\s+/gu, " ").trim();
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The human line: redacted, stripped of tool names, URLs and slugs, and clipped to one line. Null
 * means what is left is not words a person can read, so the caller has to write a real line.
 */
export function sanitiseLine(text: string, secrets: string[] = []): string | null {
  let out = redact(text, secrets);
  for (const pattern of TECHNICAL_IN_LINE) out = out.replace(pattern, " ");
  out = clip(out, STEP_LIMITS.line);
  const words = out.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return words.length >= 8 ? out : null;
}

export interface StepInput {
  stage: StepStage;
  line: string;
  status?: StepStatus;
  at?: number;
  detail?: StepDetail;
  /** Values the caller knows are secret for this turn. Removed wherever they appear. */
  secrets?: string[];
}

/**
 * One event, filtered. Returns null when the line has no human words in it after stripping: the
 * stream shows nothing rather than a function name.
 */
export function makeStep(input: StepInput, id: string): StepEvent | null {
  const line = sanitiseLine(input.line, input.secrets);
  if (!line) return null;
  const event: StepEvent = {
    id,
    stage: input.stage,
    line,
    status: input.status ?? "started",
    at: Math.max(0, Math.round(input.at ?? 0)),
  };
  if (input.detail) {
    const detail: StepDetail = {};
    if (input.detail.tool) detail.tool = redact(String(input.detail.tool), input.secrets).slice(0, 80);
    if (input.detail.note) {
      const note = clip(redact(input.detail.note, input.secrets), STEP_LIMITS.note);
      if (note) detail.note = note;
    }
    const metrics: Record<string, number> = {};
    for (const [key, value] of Object.entries(input.detail.metrics ?? {}).slice(0, STEP_LIMITS.metrics)) {
      if (typeof value === "number" && Number.isFinite(value)) metrics[clip(key, 24)] = value;
    }
    if (Object.keys(metrics).length) detail.metrics = metrics;
    if (Object.keys(detail).length) event.detail = detail;
  }
  return event;
}

/**
 * The turn's stream. Bounded, filtered on the way in, and with two views: the collapsed rows the
 * screen shows by default, and one step expanded when the person opens it.
 */
export class StepStream {
  private events: StepEvent[] = [];
  private counter = 0;
  private secrets: string[];

  constructor(secrets: string[] = []) {
    this.secrets = secrets.filter((secret) => String(secret ?? "").length >= 6);
  }

  /** Emit one step. Returns the stored event, or null when it was refused or the stream is full. */
  push(input: StepInput): StepEvent | null {
    if (this.events.length >= STEP_LIMITS.events) return null;
    this.counter += 1;
    const event = makeStep({ ...input, secrets: [...this.secrets, ...(input.secrets ?? [])] }, `s${this.counter}`);
    if (event) this.events.push(event);
    return event;
  }

  /** Collapsed by default: the short lines, and nothing else. */
  forUi(): StepRow[] {
    return this.events.map(({ detail: _detail, ...row }) => row);
  }

  /** One step opened: the detail it was allowed to keep. Undefined means there is nothing to show. */
  expand(id: string): StepEvent | undefined {
    return this.events.find((event) => event.id === id);
  }

  all(): StepEvent[] {
    return [...this.events];
  }

  get truncated(): boolean {
    return this.events.length >= STEP_LIMITS.events;
  }
}

// supabase/functions/ai-router/agent/thinking.ts
//
// The thinking stage: how the agent works a problem before it acts, and - the part that matters
// most - when it stops thinking.
//
// A thinking pass produces one working note, not prose for the user: what the request already
// settles, what is missing, which gap a read would close, which gap only he can close, and what a
// good result looks like for this specific request (the review stage reads that last part).
//
// The stop rule is here in code, not in a prompt:
//   * a gap a read can close is probed, and the number of probes is capped;
//   * a gap only he can close is asked once, and the agent does not keep thinking about it;
//   * with nothing left that changes the answer, it acts;
//   * the passes are capped, so "keep thinking" is never a way to spend the turn.
//
// Nothing here calls a model. The parse and the decision are pure, so the stop rule can be tested
// without a provider.

export type GapKind = "read" | "user" | "assume";

export interface Gap {
  /** What is missing, in one line. */
  gap: string;
  /** Who or what can settle it. */
  kind: GapKind;
  /** For `read`: the concrete probe - the skill or lookup that would settle it. */
  probe?: string;
}

export interface WorkingNote {
  /** What the request and the context already settle. */
  known: string[];
  gaps: Gap[];
  /** The approach in one line, before any step is chosen. */
  approach: string;
  /** What a good result looks like for this request. Review reads this, nothing else writes it. */
  done: string[];
  /**
   * The connected account the request reaches, or nothing when it reaches none. It is here because
   * the loop's permission gate is keyed on it: without it, "ابعت الإيميل ده لسارة" was planned onto
   * a writing skill and answered, instead of being handed back as the person's own act.
   */
  integration?: string;
}

const INTEGRATIONS = new Set(["gmail", "googledrive", "googlecalendar", "github", "web"]);

export const THINKING_LIMITS = {
  /** One thinking pass per turn. A second pass is a plan revision, which is planning's job. */
  passes: 1,
  /** Reads the agent may spend closing its own gaps before it acts or asks. */
  probes: 2,
  /** The note is a note: past this it is prose, and prose is not a working note. */
  chars: 2000,
  /** Entries per list, so a note cannot grow into an essay. */
  entries: 6,
};

function list(value: unknown, limit = THINKING_LIMITS.entries): string[] {
  return (Array.isArray(value) ? value : [])
    .map((entry) => (typeof entry === "string" ? entry.trim().slice(0, 300) : ""))
    .filter(Boolean)
    .slice(0, limit);
}

function gapKind(value: unknown): GapKind {
  const kind = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (kind === "read" || kind === "user" || kind === "assume") return kind;
  // Unknown kinds are treated as something only he can settle: the agent stops rather than guesses.
  return "user";
}

/** The model's note, validated. Null means the stage failed and the loop says so in words. */
export function parseNote(raw: string): WorkingNote | null {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  // Absurd input is refused outright; a note that is merely too long is trimmed below, because a
  // working note that is too big still has the two or three things that change behaviour in it.
  if (!text || text.length > 20000) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const approach = typeof record.approach === "string" ? record.approach.trim().slice(0, 300) : "";
  const gaps: Gap[] = (Array.isArray(record.gaps) ? record.gaps : [])
    .map((entry) => {
      if (typeof entry === "string") return { gap: entry.trim().slice(0, 300), kind: "user" as GapKind };
      const item = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
      const gap = typeof item.gap === "string" ? item.gap.trim().slice(0, 300) : "";
      const probe = typeof item.probe === "string" ? item.probe.trim().slice(0, 120) : "";
      return { gap, kind: gapKind(item.kind), probe: probe || undefined };
    })
    .filter((entry) => entry.gap.length > 0)
    .slice(0, THINKING_LIMITS.entries);
  const integration = String(record.integration ?? "").trim().toLowerCase();
  const note: WorkingNote = {
    known: list(record.known),
    gaps,
    approach,
    done: list(record.done),
    ...(INTEGRATIONS.has(integration) ? { integration } : {}),
  };
  const size = JSON.stringify(note).length;
  if (size > THINKING_LIMITS.chars) {
    // Too long to be a working note: keep the parts that change behaviour, drop the rest.
    return { known: note.known.slice(0, 3), gaps: note.gaps.slice(0, 3), approach, done: note.done.slice(0, 3) };
  }
  return note;
}

export type ThinkDecision =
  | { decision: "act"; why: string }
  | { decision: "probe"; probes: string[]; why: string }
  | { decision: "ask"; questions: string[]; why: string };

/**
 * The stop rule. Reads close gaps the agent can close itself, then he is asked once for what is
 * left, and with nothing blocking the agent acts. An assumption is not blocking: the agent states
 * it and moves, because a question about something it can decide is not worth his attention.
 */
export function decideFromNote(note: WorkingNote, probesUsed = 0): ThinkDecision {
  const blocking = note.gaps.filter((gap) => gap.kind !== "assume");
  if (blocking.length === 0) {
    return { decision: "act", why: "مفيش حاجة ناقصة تغيّر اللي هعمله." };
  }

  const probes = blocking
    .filter((gap) => gap.kind === "read" && typeof gap.probe === "string" && gap.probe.length > 0)
    .map((gap) => gap.probe as string)
    .slice(0, Math.max(0, THINKING_LIMITS.probes - probesUsed));
  if (probes.length > 0) {
    return { decision: "probe", probes, why: "فيه حاجة أقدر أعرفها بنفسي قبل ما أتحرك." };
  }

  const questions = blocking
    .filter((gap) => gap.kind === "user" || (gap.kind === "read" && !gap.probe))
    .map((gap) => gap.gap)
    .slice(0, THINKING_LIMITS.entries);
  if (questions.length > 0) {
    return { decision: "ask", questions, why: "فيه حاجة مفيش طريقة أعرفها غير منك، فمش هخمّنها." };
  }

  // Only probes are left but the budget is spent: act on what is known rather than spend the turn.
  return { decision: "act", why: "خلصت اللي أقدر أتأكد منه بنفسي، فهبدأ باللي عندي." };
}

/** The note as a person reads it: what it knew, what it needed, and what it decided. */
export function noteSummary(note: WorkingNote, decision: ThinkDecision): string {
  const lines = [`الطريقة: ${note.approach || "(مش محددة)"}`];
  if (note.known.length) lines.push(`معروف: ${note.known.join("؛ ")}`);
  if (note.gaps.length) lines.push(`ناقص: ${note.gaps.map((gap) => `${gap.gap} (${gap.kind})`).join("؛ ")}`);
  if (note.done.length) lines.push(`معنى إنها تنجح: ${note.done.join("؛ ")}`);
  lines.push(`القرار: ${decision.decision} - ${decision.why}`);
  return lines.join("\n");
}

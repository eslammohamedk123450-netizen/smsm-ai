// Memory with tiers, not one pile.
//
// Today the agent has three similarity piles and no types: `agent_memories` gets the user's raw
// message after every successful turn, `suly_task_memory` gets a summary with an importance number
// the caller picks, and quick replies get the rest. Nothing there decides that small talk is not a
// fact, nothing dedupes a fact he stated twice, and nothing marks the agent's own guess as a guess.
//
// This module is the decision, kept out of the store: what a turn is allowed to write, into which
// tier, with what evidence, and what a turn may read back and with what precedence. The store is
// injected (`MemoryPort`), so nothing here touches a table, and nothing leaves the user's own store.
//
// Four tiers, and the honest one is the fifth thing: a candidate.
//
//   chatter     not stored at all. Greetings, acknowledgements, "تمام", "شكراً". A turn that only
//               says something polite teaches the agent nothing worth a row.
//   episode     what happened: one record per turn that acted, carrying the ledger's own evidence.
//               Low precedence, time-ordered, read when he refers back to "اللي عملته امبارح".
//   fact        a durable statement about him or his world: names, dates, places, accounts,
//               relationships. Written only when he said it or a tool confirmed it, never inferred.
//   preference  how he wants things done: style, channel, format, what needs his yes. Written when
//               he states it or corrects the agent, because a correction is evidence about the rule.
//   candidate   the agent's own inference. Never read as a fact, never silent: it waits for one
//               confirmation, and the second time he says the same thing it is promoted.

export type MemoryTier = "chatter" | "episode" | "fact" | "preference" | "candidate";

/** What a turn offers the classifier. Evidence, not prose: the words he used and what ran. */
export interface TurnSample {
  /** His own message for this turn. */
  request: string;
  /** What the turn actually did, one line per action, from the ledger. Empty when nothing ran. */
  actions?: string[];
  /** The agent's own inference about him, if the thinking stage wrote one. */
  inferred?: string[];
  /** True when this turn was him correcting the agent, which is evidence about a rule. */
  correction?: boolean;
}

export interface Classification {
  tier: MemoryTier;
  keep: boolean;
  /** The words to store, already trimmed. Empty when keep is false. */
  text: string;
  /** Why this tier: read by the log line, never by the model. */
  why: string;
  /** Where it came from, so a stored line can always be traced to the turn that wrote it. */
  source: string;
}

/** A stored line. `source` is mandatory: a memory with no source is a rumour. */
export interface MemoryRecord {
  tier: Exclude<MemoryTier, "chatter">;
  text: string;
  source: string;
  at: string;
  /** For a preference: what it applies to. An unscoped rule is applied too widely. */
  scope?: string;
  /** False for a candidate: usable only after he confirms it. */
  confirmed?: boolean;
}

export interface MemoryPort {
  read(query: { text: string; tiers: MemoryTier[]; limit?: number }): Promise<MemoryRecord[]>;
  write(record: MemoryRecord): Promise<void>;
}

export const MEMORY_LIMITS = {
  /** A line longer than this is a transcript, not a memory. */
  chars: 400,
  /** How many earlier turns count as a repeat of the same thing. */
  repeatWindow: 6,
  /** What one read may bring back, and what one turn may write. */
  readLimit: 5,
  writesPerTurn: 4,
} as const;

/** Words that carry no fact and no rule. A turn made only of these is chatter. */
const SMALL_TALK = /^(?:السلام عليكم|سلام|أهلاً|اهلا|هاي|hi|hello|صباح الخير|مساء الخير|تمام|ماشي|أوكي|اوكي|ok|okay|شكراً|شكرا|تسلم|thanks|thank you|باي|bye|👍|🙏)[\s!.,،؟?]*$/iu;

/**
 * Arabic has no \b in a JavaScript regex: word boundaries are defined by [A-Za-z0-9_], so an Arabic
 * word never gets one. These patterns anchor on the separators a sentence actually uses instead.
 */
// و and ف attach to the word that follows them ("وبلاش"), so they count as a boundary too.
const A_START = "(?:^|[\\s،.:؛!؟\"'()وف])";
const A_END = "(?=$|[\\s،.:؛!؟\"'()])";

const arabicWord = (words: string[]) => new RegExp(`${A_START}(?:${words.join("|")})${A_END}`, "u");

/** A statement about him or his world, rather than a request to do something. */
const FACT_MARKERS = new RegExp(
  `${A_START}(?:أنا|انا|عندي|ساكن|شغال|بشتغل|اسمي|مراتي|ولادي|أخويا|صاحبي)${A_END}` +
    "|(?:\\bmy name\\b|\\bi live\\b|\\bi work\\b|\\bi have\\b)",
  "iu",
);

/** A rule about how things should be done, now or from now on. */
const PREFERENCE_MARKERS = new RegExp(
  `${A_START}(?:دائماً|دايماً|من دلوقتي|بلاش|ماتعملش|عايزك|يفضل|الأفضل|المفروض|لازم|بس بدون)${A_END}` +
    "|(?:\\balways\\b|\\bnever\\b|\\bi prefer\\b|\\bfrom now on\\b|\\bdon't\\b)",
  "iu",
);

export { arabicWord };

/** Credential shapes and pasted secrets: never a memory, whatever tier it claims to be. */
const SECRET_SHAPES = [
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/u,
  /\bgh[pousr]_[A-Za-z0-9]{8,}/u,
  /\bxox[abprs]-[A-Za-z0-9-]{8,}/u,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/iu,
  /\beyJ[A-Za-z0-9._-]{16,}/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|authorization|cookie)\b\s*[:=]\s*\S+/iu,
  /\b\d{13,19}\b/u,
];

export function looksSecret(text: string): boolean {
  return SECRET_SHAPES.some((pattern) => pattern.test(text));
}

function clean(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, MEMORY_LIMITS.chars);
}

/**
 * What this turn is allowed to write, if anything. One answer per turn, because a turn is one
 * thing that happened: the tier is the highest one its own evidence supports, and a turn that
 * supports none of them writes nothing.
 */
export function classifyTurn(sample: TurnSample, at: string): Classification[] {
  const request = clean(sample.request);
  const source = `turn:${at}`;
  const out: Classification[] = [];

  const nothingKept = (why: string): Classification[] => [
    { tier: "chatter", keep: false, text: "", why, source },
  ];

  if (!request) return nothingKept("empty");
  if (looksSecret(request)) return nothingKept("credential");
  if (SMALL_TALK.test(request) && (sample.actions ?? []).length === 0) return nothingKept("small_talk");

  // A turn that acted is an episode whatever else it was: what happened is worth one line, and the
  // ledger is the evidence for it.
  const actions = (sample.actions ?? []).map(clean).filter(Boolean).slice(0, MEMORY_LIMITS.writesPerTurn);
  if (actions.length) {
    out.push({
      tier: "episode",
      keep: true,
      text: `${request} → ${actions.join("؛ ")}`,
      why: "acted",
      source,
    });
  }

  // A correction is evidence about a rule, so it is a preference even when it is phrased as a
  // complaint. This is the "he should not have to say it twice" case.
  const rule = sample.correction && request.length >= 8
    ? "correction"
    : PREFERENCE_MARKERS.test(request) && request.length >= 8
    ? "stated_rule"
    : null;
  if (rule) out.push({ tier: "preference", keep: true, text: request, why: rule, source });

  // A fact and a rule are not exclusive: one message can tell the agent where he lives and how he
  // wants his summaries. Each is written under its own tier instead of one winning the turn.
  if (FACT_MARKERS.test(request) && request.length >= 8) {
    out.push({ tier: "fact", keep: true, text: request, why: "stated_fact", source });
  }

  // The agent's own guesses never become facts here. They wait as candidates for one confirmation.
  for (const guess of (sample.inferred ?? []).map(clean).filter((text) => text.length >= 8)) {
    if (looksSecret(guess)) continue;
    out.push({ tier: "candidate", keep: true, text: guess, why: "inferred", source });
  }

  if (out.length === 0) return nothingKept("nothing_worth_keeping");
  return out.slice(0, MEMORY_LIMITS.writesPerTurn);
}

/**
 * A candidate that comes back a second time is promoted: he said it again, or the agent inferred
 * the same thing twice, which is the repetition the owner asked to count as worth keeping.
 */
export function promoteOnRepeat(candidate: MemoryRecord, seen: MemoryRecord[]): MemoryRecord {
  const repeats = seen.filter(
    (record) => record.tier === "candidate" && record.text.trim() === candidate.text.trim(),
  );
  if (repeats.length === 0) return candidate;
  return { ...candidate, tier: "fact", confirmed: true };
}

/**
 * What a turn may read, in the order it may trust it. A candidate is returned but marked
 * unconfirmed, so the turn can ask about it instead of stating it.
 */
export async function readForTurn(
  port: MemoryPort,
  query: { text: string; tiers?: MemoryTier[]; limit?: number },
): Promise<{ records: MemoryRecord[]; unconfirmed: MemoryRecord[] }> {
  const tiers = query.tiers ?? ["fact", "preference", "episode", "candidate"];
  const rows = await port.read({ text: query.text, tiers, limit: query.limit ?? MEMORY_LIMITS.readLimit });
  const rank: Record<string, number> = { fact: 0, preference: 1, episode: 2, candidate: 3 };
  const sorted = [...rows].sort((a, b) => (rank[a.tier] ?? 9) - (rank[b.tier] ?? 9));
  return {
    records: sorted.filter((record) => record.tier !== "candidate" && record.confirmed !== false),
    unconfirmed: sorted.filter((record) => record.tier === "candidate" || record.confirmed === false),
  };
}

/** The lines a prompt may carry: facts first, each with where it came from. Nothing unconfirmed. */
export function memoryBlock(read: { records: MemoryRecord[]; unconfirmed: MemoryRecord[] }): string {
  const lines: string[] = [];
  if (read.records.length) {
    lines.push("What is written down about him, and where it came from:");
    for (const record of read.records) {
      lines.push(`- [${record.tier}] ${record.text} (${record.source})`);
    }
  }
  if (read.unconfirmed.length) {
    lines.push("Inferred, not confirmed - ask before stating it as fact:");
    for (const record of read.unconfirmed) lines.push(`- ${record.text} (${record.source})`);
  }
  return lines.join("\n");
}

/** Write what the turn earned. A failed write is logged, never retried silently as something else. */
export async function writeTurn(
  port: MemoryPort,
  classifications: Classification[],
  at: string,
): Promise<MemoryRecord[]> {
  const written: MemoryRecord[] = [];
  for (const entry of classifications) {
    if (!entry.keep || entry.tier === "chatter") continue;
    const record: MemoryRecord = {
      tier: entry.tier,
      text: entry.text,
      source: entry.source,
      at,
      confirmed: entry.tier !== "candidate",
    };
    await port.write(record);
    written.push(record);
  }
  return written;
}

// Five memories, and the rule for what each turn is allowed to carry.
//
// `account_memory.ts` answers "what does this account know". This module answers the
// question that comes after it: of everything the account knows, the project has
// recorded and the company has published, what belongs in *this* turn's prompt.
//
// The scopes and where they live (migration 20261213220000_memory_scopes.sql):
//
//   الشخص        person        agent_memories, scope 'person'        private to the account
//   الكلام       conversation  agent_memories, scope 'conversation'  private to the account
//   الشغل        work          suly_work_log + suly_work_state       the project's own record
//   الشركة       company       suly_company_memory                   shared, never volunteered
//   عن نفسها     self          suly_self_memory                      shared, carried every turn
//
// Two rules decide the block, and both are tested:
//
//   1. Her identity and what she can do today are on every turn. Without them she
//      introduces herself differently on the app, the bot and the site.
//   2. Company memory is never volunteered. A fact about Suly enters the prompt only
//      when the message asks about Suly - otherwise "شركة" would leak into a greeting.
//
// The work slice is the strongest of the five, and the reason is what it holds: not
// "what broke" but the cause, the fix and the rule that stops it breaking again. A
// work row that has been seen more than once is a repeat, and the block says so out
// loud, because the failure the owner keeps naming is a second agent re-fixing a
// break that was already fixed and written down.

import { containsSensitiveText } from "./prompt_keys.ts";
import { isOpeningTurn } from "./account_memory.ts";

/** The tag the store carries on a row that is known to have come out of a probe. */
export const PROBE_SOURCE_TAG = "probe-source";

const UUID_SHAPED =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MemoryScope =
  | "person"
  | "conversation"
  | "work"
  | "company"
  | "self";

export interface PersonMemory {
  id: string;
  content: string;
  kind: string;
  title: string | null;
  surface: string | null;
  importance: number;
  updated_at: string | null;
  /** The feature this memory belongs to, or null when it belongs to the whole account. */
  feature?: string | null;
}

export interface WorkEntry {
  id: string;
  area: string | null;
  title: string;
  symptom: string | null;
  cause: string | null;
  fix: string | null;
  rule: string | null;
  state: string;
  commit_ref: string | null;
  deploy_slug: string | null;
  deploy_version: number | null;
  hits: number;
  last_seen_at: string | null;
}

export interface WorkStateRow {
  area: string;
  current_state: string;
  open_items: string[] | null;
  updated_at: string | null;
}

export interface CompanyFact {
  subject: string;
  fact: string;
  source: string | null;
  importance: number;
}

export interface SelfFact {
  aspect: string;
  statement: string;
}

export interface MemoryContext {
  person: PersonMemory[];
  conversation: PersonMemory[];
  work: { state: WorkStateRow[]; entries: WorkEntry[] };
  company: CompanyFact[];
  self: SelfFact[];
  /**
   * The read itself failed. This is not an account with nothing stored, and until 22 Dec the two
   * were the same value: a read that threw returned the empty context, every caller took it for
   * «he never told me that», and the reply said «معنديش أي معلومة عن أختك» on a turn whose rows were
   * in the table. Measured: the read returned in 0 ms when replayed by hand, and nothing recorded
   * which turn it failed on, because the only trace was a console line.
   */
  readFailed?: boolean;
}

export const EMPTY_MEMORY_CONTEXT: MemoryContext = {
  person: [],
  conversation: [],
  work: { state: [], entries: [] },
  company: [],
  self: [],
};

function text(value: unknown, max = 2000): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * The words of a chat message, without the punctuation stuck to them.
 *
 * Arabic in a chat carries its question mark inside the word: «منة؟» is «منة». The matcher compared
 * the raw word, so a question that named his sister by name matched nothing and the memory block came
 * out empty - «مين منة؟» returned no rows for an account holding «عنده أخت اسمها منة» (measured 22
 * Dec, running the real function on the real rows). Punctuation is a shape of the sentence, not part
 * of the name.
 */
function normalizeForMatch(value: string, max = 4000): string {
  return text(value, max)
    .toLowerCase()
    .replace(/[؟?!.,،؛;:«»"'()\[\]{}…\-–—_/\\|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function list<T>(value: unknown, map: (row: any) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.map(map).filter((row): row is T => row !== null);
}

/**
 * Which feature this turn is in, read from the same intent words the planner's door uses.
 *
 * Two answers matter here and both are the quiet ones:
 *   - nothing matches -> null, and with null the store loads only the rows that belong to no
 *     feature. A turn we cannot place loads less, never more.
 *   - two features match at once -> also null, for the same reason. A sentence that names his
 *     company and his invitations is not a turn in either, and guessing would put one feature's
 *     memory into a turn about the other - the wrong-but-quiet failure this rule exists to stop.
 */
export function featureFor(
  text: string,
  offers: Record<string, { intent: RegExp }>,
): string | null {
  const value = String(text ?? "");
  if (!value.trim()) return null;
  let found: string | null = null;
  for (const [key, offer] of Object.entries(offers)) {
    if (!offer || !(offer.intent instanceof RegExp)) continue;
    if (!offer.intent.test(value)) continue;
    if (found !== null && found !== key) return null;
    found = key;
  }
  return found;
}

/**
 * The memories that may be read back to him.
 *
 * On 13 Dec a probe typed «افتكر إنّي بحب القهوة السادة الصبح» into a harness conversation, the
 * writer stored it as a fact about him with importance 5, and on 15 Dec she told him his morning
 * coffee was black. The row was not invented and it was not his: it came out of a test.
 *
 * The test is on the row's own provenance, never on how the text reads. A filter that guessed from
 * the wording would drop things he really said, and nobody would ever see it happening. Two facts
 * count as provenance: the conversation the row was written from, and the marker the store carries
 * on rows already known to be a probe's.
 *
 * A lookup that fails keeps every row: losing the whole memory block because one read broke is
 * worse, and louder, than keeping a row that may have come from a test.
 */
async function dropProbeSourced(
  supabase: any,
  memories: PersonMemory[],
): Promise<PersonMemory[]> {
  if (memories.length === 0) return memories;
  if (typeof supabase?.from !== "function") return memories;
  try {
    const { data, error } = await supabase
      .from("agent_memories")
      .select("id, source_ref, tags")
      .in("id", memories.map((memory) => memory.id));
    if (error) throw new Error(error.message);
    const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
    if (rows.length === 0) return memories;
    const marked = new Set<string>();
    const sourceOf = new Map<string, string>();
    for (const row of rows) {
      const id = String(row.id ?? "");
      if (!id) continue;
      const source = String(row.source_ref ?? "").trim();
      if (source) sourceOf.set(id, source);
      const tags = Array.isArray(row.tags)
        ? row.tags.map((tag: unknown) => String(tag))
        : typeof row.tags === "string"
        ? [row.tags]
        : [];
      if (tags.includes(PROBE_SOURCE_TAG)) marked.add(id);
    }
    // Only a uuid can name a conversation; a source like «telegram 2026-12-11 16:01» is a label and
    // asking the conversations table about it would fail the whole lookup.
    const sources = [...new Set(sourceOf.values())].filter((value) => UUID_SHAPED.test(value));
    const testSources = new Set<string>();
    if (sources.length > 0) {
      const { data: conversations, error: conversationError } = await supabase
        .from("suly_conversations")
        .select("id, is_test")
        .in("id", sources);
      if (conversationError) throw new Error(conversationError.message);
      for (const row of (Array.isArray(conversations) ? conversations : []) as Record<string, unknown>[]) {
        const id = String(row.id ?? "");
        // The flag the harness sets, and nothing about the words in the conversation. A title is the
        // first message (`telegram-webhook/handler.ts:472`), so «إيه رأيك في الharness الجديد؟» from a
        // real person made every memory of that conversation disappear on 21 Dec. The writer was
        // fixed first and this lock kept the same hole; a second lock that catches real memories is
        // worse than no second lock.
        if (row.is_test === true) testSources.add(id);
      }
    }
    return memories.filter((memory) => {
      if (marked.has(memory.id)) return false;
      const source = sourceOf.get(memory.id);
      return !source || !testSources.has(source);
    });
  } catch (error) {
    // Failing open is the right direction here: losing his whole memory block because one lookup
    // broke is worse than keeping a row that may be a probe's. But it must not be silent, or the
    // filter disappears and nothing in the record says so. Named event, the count it kept, the error.
    console.warn(
      "memory_provenance_unavailable",
      JSON.stringify({
        kept: memories.length,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return memories;
  }
}

/** The read path. One call, five slices, already ranked and bounded by the store. */
export async function readMemoryContext(
  supabase: any,
  userId: string,
  query: string,
  options: { limit?: number; feature?: string | null } = {},
): Promise<MemoryContext> {
  if (!userId) return EMPTY_MEMORY_CONTEXT;
  try {
    const { data, error } = await supabase.rpc("suly_memory_context", {
      p_user_id: userId,
      p_query: text(query, 500),
      p_limit: Math.min(40, Math.max(1, Math.trunc(options.limit ?? 12))),
      // Null when this turn is not in a feature, which is what keeps a tagged row out of it.
      p_feature: options.feature ?? null,
    });
    if (error) throw new Error(error.message);
    const raw = (data ?? {}) as Record<string, unknown>;
    const work = (raw.work ?? {}) as Record<string, unknown>;
    const person = list<PersonMemory>(raw.person, (row) => {
      const content = text(row?.content);
      if (!row?.id || !content) return null;
      return {
        id: String(row.id),
        content,
        kind: text(row.kind, 24) || "fact",
        title: row.title ? text(row.title, 200) : null,
        surface: row.surface ? text(row.surface, 24) : null,
        importance: Number(row.importance ?? 3),
        updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
        feature: row.feature ? text(row.feature, 40) : null,
      };
    });
    const conversation = list<PersonMemory>(raw.conversation, (row) => {
      const content = text(row?.content);
      if (!row?.id || !content) return null;
      return {
        id: String(row.id),
        content,
        kind: text(row.kind, 24) || "task",
        title: row.title ? text(row.title, 200) : null,
        surface: row.surface ? text(row.surface, 24) : null,
        importance: Number(row.importance ?? 3),
        updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
        feature: row.feature ? text(row.feature, 40) : null,
      };
    });
    // A memory is only worth reading if the turn it came from was his. What a probe typed under his
    // account is in the same table as what he said, so the rows are checked against their own source
    // before any of them reaches the prompt.
    const kept = await dropProbeSourced(supabase, [...person, ...conversation]);
    const keptIds = new Set(kept.map((memory) => memory.id));
    return {
      person: person.filter((memory) => keptIds.has(memory.id)),
      conversation: conversation.filter((memory) => keptIds.has(memory.id)),
      work: {
        state: list<WorkStateRow>(work.state, (row) => {
          const current = text(row?.current_state, 600);
          if (!row?.area || !current) return null;
          return {
            area: text(row.area, 40),
            current_state: current,
            open_items: Array.isArray(row.open_items)
              ? row.open_items.map((item: unknown) => text(item, 200)).filter(
                Boolean,
              )
              : null,
            updated_at: typeof row.updated_at === "string"
              ? row.updated_at
              : null,
          };
        }),
        entries: list<WorkEntry>(work.entries, (row) => {
          const title = text(row?.title, 300);
          if (!row?.id || !title) return null;
          return {
            id: String(row.id),
            area: row.area ? text(row.area, 40) : null,
            title,
            symptom: row.symptom ? text(row.symptom, 400) : null,
            cause: row.cause ? text(row.cause, 400) : null,
            fix: row.fix ? text(row.fix, 400) : null,
            rule: row.rule ? text(row.rule, 400) : null,
            state: text(row.state, 16) || "fixed",
            commit_ref: row.commit_ref ? text(row.commit_ref, 40) : null,
            deploy_slug: row.deploy_slug ? text(row.deploy_slug, 40) : null,
            deploy_version:
              row.deploy_version === null || row.deploy_version === undefined
                ? null
                : Number(row.deploy_version),
            hits: Math.max(1, Number(row.hits ?? 1)),
            last_seen_at: typeof row.last_seen_at === "string"
              ? row.last_seen_at
              : null,
          };
        }),
      },
      company: list<CompanyFact>(raw.company, (row) => {
        const fact = text(row?.fact, 600);
        if (!fact) return null;
        return {
          subject: text(row.subject, 60) || "company",
          fact,
          source: row.source ? text(row.source, 120) : null,
          importance: Number(row.importance ?? 3),
        };
      }),
      self: list<SelfFact>(raw.self, (row) => {
        const statement = text(row?.statement, 600);
        if (!statement) return null;
        return { aspect: text(row.aspect, 24) || "character", statement };
      }),
    };
  } catch (error) {
    console.warn(
      "Memory context is unavailable for this request:",
      error instanceof Error ? error.message : String(error),
    );
    // The failure travels with the context instead of becoming an empty one. An empty context says
    // «he never told me that», which is a claim about the person; this says the store could not be
    // read, which is a claim about the turn. The block below writes the second one into the prompt.
    return { ...EMPTY_MEMORY_CONTEXT, readFailed: true };
  }
}

/** Whole question, then any word of three letters or more. Same rule the store uses. */
export function relevance(query: string, body: string): number {
  const q = normalizeForMatch(query, 500);
  const b = normalizeForMatch(body, 4000);
  if (!q || !b) return 0;
  if (q.length >= 3 && b.includes(q)) return 2;
  const words = q.split(/\s+/).filter((word) => word.length >= 3);
  return words.some((word) => b.includes(word)) ? 1 : 0;
}

/** "فين وصلنا؟" - the question the work slice exists to answer. */
const WORK_INTENT = new RegExp(
  [
    "فين\\s+وصلنا",
    "وصلنا\\s+لفين",
    "فين\\s+وقفنا",
    "وقفنا\\s+فين",
    "إيه\\s+اللي\\s+حصل",
    "ايه\\s+اللي\\s+حصل",
    "إيه\\s+الوضع",
    "ايه\\s+الوضع",
    "الحالة\\s+إيه",
    "الحالة\\s+ايه",
    "آخر\\s+حاجة",
    "اخر\\s+حاجة",
    "إيه\\s+اللي\\s+اتعمل",
    "ايه\\s+اللي\\s+اتعمل",
    "إيه\\s+اللي\\s+خلص",
    "ايه\\s+اللي\\s+خلص",
    "كان\\s+اتصلح",
    "اتصلح\\s+قبل",
    "حصل\\s+قبل\\s+كده",
    "رجعت\\s+تاني",
    "رجع\\s+تاني",
    "بيكسر",
    "بايظ",
    "باظ",
    "مش\\s+شغال",
    "مش\\s+بيشتغل",
    "مش\\s+بتشتغل",
    "وقع",
    "بيفشل",
    "فشل",
    "error",
    "crash",
    "broke",
    "broken",
    "regression",
    "where\\s+did\\s+we",
    "status",
    "fix",
    "bug",
  ].join("|"),
  "i",
);

export function workIntent(query: string): boolean {
  return WORK_INTENT.test(text(query, 500));
}

/** Only a message that is actually about Suly may carry a Suly fact. */
const COMPANY_INTENT = new RegExp(
  [
    "سولي",
    "سولينا",
    "الشركة",
    "شركتك",
    "شركتكم",
    "رفيق",
    "رافي",
    "سوميجا",
    "سوميغا",
    "بوابة",
    "المنتجات",
    "منتجاتكم",
    "منتج",
    "المؤسس",
    "مؤسس",
    "أسست",
    "اتأسست",
    "إيميل",
    "ايميل",
    "تواصل",
    "الدعم",
    "suly",
    "rafeeq",
    "somega",
    "company",
    "product",
    "gateway",
    "support@",
    "info@",
  ].join("|"),
  "i",
);

export function companyIntent(query: string): boolean {
  return COMPANY_INTENT.test(text(query, 500));
}

/** "تعرفيني؟" - the one question where a memory must not be recited. */
const IDENTITY_INTENT =
  /(?:تعرفيني|تعرفني|فاكرني|فاكر\s+إني|فاكر\s+اني|بتفتكرني|تفتكرني|عارفني|عرفني\s+نفسي|مين\s+أنا|مين\s+انا|do\s+you\s+know\s+me|remember\s+me)/i;

/**
 * "إيه اللي فاكره عني؟" - the question that asks what she remembers, which is the same turn from
 * the block's point of view as a greeting: it is about the person, not about a task. Without this
 * the gift preference he stated on 11 Dec scored nothing here and the block was identical to «هلا».
 */
const MEMORY_QUESTION =
  /(?:فاكره?\s+عني|فاكرة\s+عني|عارفه?\s+عني|اللي\s+فاكره|اللي\s+فاكرة|إيه\s+اللي\s+تعرفه?\s+عني|ايه\s+اللي\s+تعرفه?\s+عني|بتفتكري\s+إيه|بتفتكري\s+ايه|إيه\s+اللي\s+في\s+ذاكرتك|ايه\s+اللي\s+في\s+ذاكرتك|what\s+do\s+you\s+remember\s+about\s+me)/i;

export function identityIntent(query: string): boolean {
  return IDENTITY_INTENT.test(text(query, 500));
}

export interface MemoryBlockOptions {
  query: string;
  /**
   * True when this turn tried to write the row and the write did not land.
   *
   * It is the only reason a block exists without a memory: a turn that failed to save must not claim
   * it saved, and a turn with nothing to save keeps answering byte for byte as it does today.
   */
  saveFailed?: boolean;
  surface?: string | null;
  /** What this account can actually use right now, from the connection table. */
  capabilities?: string[];
  /** The account's own name, when the turn already knows it. */
  accountName?: string | null;
  /**
   * The last few things he said, oldest first.
   *
   * The work log is the project's record, and it belongs in a turn that is about the work - not in
   * one that happens to share a word with it. Work therefore rides on the conversation: a turn that
   * names the work opens the slice, and so does a turn that follows one which did.
   */
  conversation?: string[];
  maxChars?: number;
}

export interface MemoryBlockResult {
  block: string | null;
  included: MemoryScope[];
  dropped: MemoryScope[];
}

const SELF_LABEL: Record<string, string> = {
  name: "اسمك",
  character: "طبعك",
  boundary: "خط أحمر",
  capability: "بتعرفي تعملي",
  limit: "لسه مش بتعرفي",
};

/**
 * The block the router puts in the prompt. It is built from the five slices and the
 * turn's own words, and it says which slice each line came from so a wrong line can be
 * traced to its table instead of being argued about.
 */
/**
 * The words that carry no meaning on their own.
 *
 * This is not a rule about what qualifies as memory. It is the definition of a match: «اللي»,
 * «إيه» and «عني» are in almost every Arabic sentence, so a hit on one says nothing about the
 * subject. On 15 Dec a single such hit put the whole project work log into «إيه اللي فاكره عني؟»
 * on an account that had never seen the project.
 */
const FUNCTION_WORDS = new Set([
  "اللي", "إيه", "ايه", "إيش", "ايش", "فين", "امتى", "إمتى", "ليه", "ازاي", "إزاي", "مين", "هل",
  "عني", "عنه", "عنها", "فيه", "فيها", "منه", "منها", "ليه", "كده", "كدا", "ده", "دي", "دول",
  "أنا", "انا", "انت", "إنت", "انتي", "إنتي", "احنا", "إحنا", "هو", "هي", "هم", "كان", "كانت",
  "كنت", "يكون", "بقى", "بقت", "لسه", "دلوقتي", "النهاردة", "النهارده", "امبارح", "بكرة", "بكره",
  "حاجة", "حاجه", "أي", "اي", "كل", "بعض", "مع", "على", "علي", "في", "فى", "من", "عن", "إلى",
  "الى", "لحد", "لما", "لو", "علشان", "عشان", "زي", "برضو", "بس", "ولا", "أو", "او", "مش", "ما",
  "لا", "إن", "ان", "قال", "بعد", "قبل", "تاني", "تانيين", "أوي", "اوي", "خالص", "يعني",
]);

/** Words of four letters or more that can mean something: the ones a match is allowed on. */
function contentWords(value: string): string[] {
  return text(value, 4000)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.replace(/^ال/, ""))
    .filter((word) => word.length >= 4 && !FUNCTION_WORDS.has(word));
}

/**
 * How much of this entry the question actually names.
 *
 * One shared word is a coincidence unless it is long enough to be a term of its own: two shared
 * content words, or one of six letters or more, is the question naming the work.
 */
function workOverlap(query: string, corpus: string): { shared: number; longest: number } {
  const said = new Set(contentWords(query));
  if (said.size === 0) return { shared: 0, longest: 0 };
  let shared = 0;
  let longest = 0;
  for (const word of new Set(contentWords(corpus))) {
    if (said.has(word)) {
      shared += 1;
      longest = Math.max(longest, word.length);
    }
  }
  return { shared, longest };
}

/**
 * How much a row still counts, and how old it is.
 *
 * A stable attribute - a name, a city, an employer - does not get less true with age, so a fact keeps
 * its weight and only says its date once it is old. Anything about now does decay: a preference or a
 * note loses one rank every 30 days, because a preference said in March should not outrank what he
 * said this week. One sentence to explain, no new column: updated_at and kind are already on the row.
 */
const DECAY_DAYS = 30;
const STALE_DAYS = 90;

function ageInDays(updatedAt: string | null | undefined): number {
  const at = updatedAt ? Date.parse(updatedAt) : NaN;
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, Math.floor((Date.now() - at) / 86_400_000));
}

function effectiveImportance(memory: PersonMemory): number {
  if (memory.kind === "fact") return memory.importance;
  return Math.max(1, memory.importance - Math.floor(ageInDays(memory.updated_at) / DECAY_DAYS));
}

/**
 * The words a question and a memory can share, with the Arabic endings that hide a match taken off.
 *
 * «أختي» in the question and «أخته» in the row are the same sister; without this the block could not
 * tell which rows answer a question about her. Short words are dropped, and so are the prepositions,
 * because «في» appears in every sentence and would name a person on every turn.
 */
const STEM_STOP = new Set(["في", "من", "عن", "على", "الى", "إلى", "مع", "هو", "هي", "انا", "أنا", "انت", "إنت", "ايه", "إيه", "كان", "كانت", "اللي", "التي", "الذي"]);

function stemWords(value: string): string[] {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    // The same word is written with and without its hamza in one conversation: the query is
    // normalised by text() and the stored row is not, so «أختي» and «اختي» have to stem alike.
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.replace(/^(?:وال|بال|كال|فال|لل|ال|و|ب|ل|ف|ك)/u, ""))
    // The ending comes off only when a word is still there afterwards. «منة» is a name and its last
    // letter is its ending: stripped it is «من», two letters, so the name disappeared from every
    // match - which is why a question that named her matched nobody.
    .map((word) => {
      const stripped = word.replace(/(?:ها|هم|هما|كم|كن|نا|ين|ون|ات|ي|ه|ة|ك)$/u, "");
      return stripped.length >= 3 ? stripped : word;
    })
    .filter((word) => word.length >= 3 && !STEM_STOP.has(word));
}

export function namedHits(query: string, memory: { title?: string | null; content: string }): number {
  const asked = new Set(stemWords(query));
  if (asked.size === 0) return 0;
  return stemWords(`${memory.title ?? ""} ${memory.content}`).filter((word) => asked.has(word)).length;
}

/** The turn tried to save what he said and the save did not land. She says so, plainly. */
const SAVE_FAILED_LINE =
  "[قاعدة] الحفظ ماحصلش: اللي هو قاله دلوقتي مش متسجل عندك. متقوليهوش إنك حفظتيه، ومتوعديهوش إنك هتفتكريه، وقولي بصراحة إنه مش متسجل عندك دلوقتي.";

/** The one rule that keeps her from talking about a store she cannot see. */
const BOUNDARY_LINE =
  "[قاعدة] متتكلميش عن التسجيل: متقوليش إن حاجة اتسجلت ولا إنها مش متسجلة، ومتوعديش بيه كمان: متقوليش «هفتكر» ولا «هفتكر هنا» ولا «هسجل» ولا «هحفظ»، لأن الوعد بالكتابة كلام عن المخزن زي إنها اتسجلت، وبتقوليه قبل ما تعرفي إنها حصلت. اللي عندك هو اللي فوق ده، ولو مش موجود قولي إنك مش متأكدة.\n[قاعدة] اللي بتقدري عليه مش حاجة تخمّنيها: ولو الأداة اشتغلت قولي إنها اشتغلت، ولو فشلت قولي إن الأداة فشلت، ومتقوليش «مش قادرة» عن حاجة عندك أداة ليها قبل ما تجربيها.\n[قاعدة] ومتوعديش بتسليم بعدين غير لما اللي فتحتيه يقدر يسلّمه فعلاً: متوعديش بملف أو PDF غير لما الأداة تكون عملته، ولو مش قادرة قولي اللي تقدري تسلميه دلوقتي.\n[قاعدة] اللي فوق ده حقائق عنه، صح زي ما هي: متكذبهاش، ومتقوليش إنك غلطتي في حاجة مكتوبة صح، ومتصححيش حاجة هو قالها من غير ما تقولي إنك مش متأكدة.";

/**
 * A question about the past is a question to search, not a prompt to fill.
 *
 * «فاكر لما كنا بنتكلم عن...» is asking for something specific that is somewhere in the account, and
 * the answer is to retrieve it. A plain turn is the opposite: nothing should be carried that the
 * message is not about, because a block of unrelated rows is what makes her mix topics.
 */
const PAST_QUESTION = /فاكر|فاكرة|فاكره|لما كنا|قبل كده|قبل كدا|زمان|المرة اللي|اتكلمنا|كنا بنتكلم/;

export function isPastQuestion(query: string): boolean {
  return PAST_QUESTION.test(text(query, 500));
}

/** What an account with no rows at all is told, once, instead of being left to fill the silence. */
export const NOTHING_RECORDED_BLOCK =
  "دي ذاكرة الحساب. مفيش أي حاجة مسجلة عن صاحب الحساب لسه. " +
  "أي حاجة تقوليها عنه لازم تكون جاية من كلامه في المحادثة دي، ومتقوليش ولا تكتبي حاجة عنه مش مكتوبة هنا.";

/**
 * The read failed. It is not the same sentence as «nothing is stored», and it must not be.
 *
 * Measured 22 Dec: two rows about his sister were in the table, the read came back empty on the turn,
 * and the reply was «معنديش أي معلومة عن أختك» - a true statement about the block and a false one
 * about what he had told her. A turn that cannot read says so, and does not turn it into his silence.
 */
export const MEMORY_UNAVAILABLE_LINE =
  "[قاعدة] ذاكرة الحساب مش متاحة في اللفة دي: قراءة الذاكرة نفسها وقعت، مش إنه مفيش حاجة متسجلة. متقوليش «معنديش أي معلومة» ولا «مفيش عندي حاجة عنك» في اللفة دي؛ قولي إنك مش قادرة توصل للي محفوظ دلوقتي، ولو السؤال محتاج حاجة هو قالها قبل كده قولي إنك محتاجة تسأليه تاني في اللفة دي.";

/**
 * What the planner is told about this person at the first step, in the same words the answer model
 * gets. Empty when there is nothing to say - which is not the same as a failed read, and the two
 * must not look alike in the prompt.
 */
export function memoryNoteLines(context: MemoryContext): string[] {
  if (context.readFailed) return [MEMORY_UNAVAILABLE_LINE];
  if (context.person.length === 0) return [];
  return [
    "Things this person told you before, in their own words. When their request refers to something they told them earlier, the answer is here: use it, and do not ask them to repeat what they already said.",
    ...context.person.map((memory, index) => `${index + 1}. ${memory.content}`),
  ];
}

export function buildMemoryBlock(
  context: MemoryContext,
  options: MemoryBlockOptions,
): MemoryBlockResult {
  const query = text(options.query, 500);
  const maxChars = Math.max(
    400,
    Math.min(4000, Math.trunc(options.maxChars ?? 1800)),
  );
  const included: MemoryScope[] = [];
  const dropped: MemoryScope[] = [];
  const sections: string[] = [];
  // The self section is gone from the block. Measured on 15 Dec, it was 804 characters on every turn,
  // and what it held was not memory: eight boundary rules about her own identity («متعرفيش نفسك
  // أبداً كبوت شركة»), the same instructions the static prompt already carries, plus a line listing
  // the connected services that the connection block already says. Identity belongs in the prompt,
  // not in a per-turn block that re-reads the database to say it again.
  dropped.push("self");

  // What the block carries about the person. On a turn about a task a row has to earn its place: a
  // word match, or importance 4 and above. On a turn about the person - a greeting, «تعرفيني؟»,
  // «إيه اللي فاكره عني؟» - the few rows that matter are carried without a match, because a greeting
  // scores nothing against anything and a block that says nothing on «هلا» is the whole reason she
  // does not feel like she remembers him.
  //
  // A stated preference is carried on a person turn whatever its importance: «عايز فكرة هدية بسيطة
  // لأمي مش غالية» is importance 3, scores nothing, and was stored and never said. Importance is a
  // number the writer guesses; the kind is not. Two lines at most, so it can never become a dump.
  const personScored = context.person
    .map((memory) => ({
      memory,
      score: relevance(query, `${memory.title ?? ""} ${memory.content}`),
      hits: namedHits(query, memory),
    }))
    // When the question names a person, that person's rows come first: he asked about his sister, so
    // the block is about his sister before it is about anything else, and inside that set the row that
    // answers what was asked comes before the row that only names her. Measured on 15 Dec:
    // «اسم أختي إيه وفين ساكنة؟» rendered two lines, both the sister's name, and the city row that
    // answers the second half of the question never reached her.
    .sort((a, b) =>
      b.hits - a.hits ||
      b.score - a.score ||
      effectiveImportance(b.memory) - effectiveImportance(a.memory) ||
      String(b.memory.updated_at ?? "").localeCompare(
        String(a.memory.updated_at ?? ""),
      )
    );
  const asksWhoAmI = identityIntent(query);
  const asksAboutMemory = MEMORY_QUESTION.test(text(query, 500));
  // A question that names a person is a person turn, whatever shape it has: «اسم أختي إيه وفين
  // ساكنة؟» is not a greeting and not «تعرفيني؟», so it was judged a task turn and the gate below
  // dropped every row that scored nothing - the city among them. A named person's set may carry five
  // lines: the identity limit of two is too small for a two-part question about one person. A question
  // that names nobody keeps today's limit and today's order exactly.
  // A message that names someone carries that person's rows whatever their importance: a name is the
  // strongest thing a question says about a person, and the rows about her are usually importance 1
  // to 3, under the floor a task turn keeps. This is the only place the name matters - a `hits` test
  // on the gate below could never change an outcome, because a row with hits makes this true.
  const namesAPerson = personScored.some((row) => row.hits > 0);
  const personTurn = isOpeningTurn(query) || asksWhoAmI || asksAboutMemory || namesAPerson;
  // Measured on 16 Dec: a plain «هلا» carried 841 characters and 281 estimated tokens, most of it rows
  // the message was not about. The cap is smaller now and the retrieval decides what fills it: a past
  // question searches and may carry five matching rows, a named person carries three, and a plain turn
  // carries two. If an answer needs more than that, the turn needs a search, not a bigger block.
  const pastQuestion = isPastQuestion(query);
  const personLimit = namesAPerson ? 4 : asksWhoAmI ? 2 : pastQuestion ? 5 : personTurn ? 2 : 2;
  const PREFERENCE_LINES = 2;
  const PERSON_CHARS = 300;
  const personLines: string[] = [];
  let preferenceLines = 0;
  let personChars = 0;
  let staleLines = 0;
  for (const { memory, score, hits } of personScored) {
    if (personLines.length >= personLimit) break;
    const isPreference = memory.kind === "preference";
    if (isPreference && preferenceLines >= PREFERENCE_LINES) continue;
    // On a task turn only a match or an important row is carried; on a person turn the row is here
    // because it is about him, which is the only reason a greeting can carry anything at all.
    // The gate reads the same weight the ranking uses. Reading raw importance here let an old
    // preference keep passing the gate while its ranking decayed, which is the one thing the
    // freshness rule exists to stop.
    // On a task turn a row has to match the message or be important. Tried stricter on 16 Dec - a
    // match and nothing else - and it dropped a named person's rows, because «names a person» is read
    // off the row's own words rather than the question's, so a question about a sister scored zero
    // against her rows and the block came out empty. That strict gate needs the detection fixed
    // first; the caps and the trimmed rules are where tonight's cost came down.
    if (!personTurn && score === 0 && effectiveImportance(memory) < 4) continue;
    // Past ninety days the line says how old it is, so she can say it instead of stating it as
    // today's truth. Nothing is dropped: an old city is still his city, it is just from then.
    const age = ageInDays(memory.updated_at);
    const stamp = age >= STALE_DAYS && memory.updated_at
      ? `(من ${memory.updated_at.slice(0, 10)}، قديم) `
      : "";
    const line = `- ${stamp}${memory.content}`;
    if (personChars + line.length > PERSON_CHARS) break;
    personLines.push(line);
    personChars += line.length;
    if (stamp) staleLines += 1;
    if (isPreference) preferenceLines += 1;
  }
  if (personLines.length > 0) {
    included.push("person");
    sections.push(
      asksWhoAmI
        ? `[الشخص] هو سأل إذا كنتي فاكراه. متقرايش السجل عليه: الاسم الأول، وحاجة عادية واحدة على الأكثر، وبعدها سكوت.\n${
          personLines.join("\n")
        }`
        : `[الشخص] حقائق عنه قالها بنفسه، وهي صح. استخدميها كخلفية، ومتنطقيش بها من غير مناسبة، ومتكذبهاش.\n${
          personLines.join("\n")
        }${
          staleLines > 0
            ? "\nاللي مكتوب عليه «قديم» قولي إنه من التاريخ المكتوب، واتأكدي منه قبل ما تعتمدي عليه."
            : ""
        }`,
    );
  } else {
    dropped.push("person");
  }

  // The thread of the conversation is carried only where it touches the message. Three lines on every
  // turn was preloading like the rest: measured on 16 Dec it was 150 characters of a greeting's block
  // and none of it was about the greeting.
  const relevantConversation = context.conversation.filter((memory) => relevance(query, memory.content) > 0);
  const conversationLines = (relevantConversation.length > 0 ? relevantConversation : context.conversation.slice(0, 1))
    .slice(0, 2)
    .map((memory) =>
    `- ${memory.content}`
  );
  if (conversationLines.length > 0) {
    included.push("conversation");
    sections.push(
      `[الكلام] خيط الكلام اللي قبله، عشان متبدأيش من الصفر:\n${
        conversationLines.join("\n")
      }`,
    );
  } else {
    dropped.push("conversation");
  }

  // Work appears when there is work in this conversation: this turn names it, or one of the last
  // few does. Not because the project has entries, and not because a function word appears in both.
  const conversationTurns = (options.conversation ?? [])
    .map((turn) => text(turn, 500))
    .filter((turn) => turn.length > 0)
    .slice(-3);
  const workRelevant = workIntent(query) || conversationTurns.some((turn) => workIntent(turn));
  const matchedWork = context.work.entries
    .map((entry) => ({
      entry,
      overlap: workOverlap(
        query,
        [entry.title, entry.symptom, entry.cause, entry.rule, entry.area]
          .filter(Boolean).join(" "),
      ),
    }))
    .filter((row) => row.overlap.shared >= 2 || row.overlap.longest >= 6);
  const openWork = context.work.entries.filter((entry) =>
    entry.state === "open" || entry.state === "watching"
  );
  if (workRelevant || matchedWork.length > 0) {
    included.push("work");
    const stateLines = workRelevant
      ? context.work.state.slice(0, 6).map((row) => {
        const open = row.open_items && row.open_items.length > 0
          ? ` — مفتوح: ${row.open_items.join("؛ ")}`
          : "";
        return `- ${row.area}: ${row.current_state}${open}`;
      })
      : [];
    const picked = [...matchedWork.map((row) => row.entry), ...openWork]
      .filter((entry, index, all) =>
        all.findIndex((other) => other.id === entry.id) === index
      )
      .slice(0, 3);
    const entryLines = picked.map((entry) => {
      const parts = [`- ${entry.title}`];
      if (entry.cause) parts.push(`السبب: ${entry.cause}`);
      if (entry.fix) parts.push(`العلاج: ${entry.fix}`);
      if (entry.rule) parts.push(`القاعدة: ${entry.rule}`);
      if (entry.commit_ref) {
        parts.push(
          `(${entry.deploy_slug ?? "commit"} ${entry.commit_ref}${
            entry.deploy_version ? ` v${entry.deploy_version}` : ""
          })`,
        );
      }
      return parts.join(" | ");
    });
    const repeats = picked.filter((entry) => entry.hits > 1);
    const repeatLine = repeats.length > 0
      ? `\nده حصل قبل كده (${
        repeats.map((entry) => `${entry.title} ×${entry.hits}`).join("، ")
      }): اقرا العلاج اللي اتسجل قبل ما تبدأ من الأول.`
      : "";
    sections.push(
      `[الشغل] سجل المشروع: كل حاجة اتكسرت، سببها، علاجها، والقاعدة اللي طلعت منها.\n` +
        `${[...stateLines, ...entryLines].join("\n")}${repeatLine}`,
    );
  } else {
    dropped.push("work");
  }

  if (companyIntent(query)) {
    included.push("company");
    const lines = context.company.slice(0, 10).map((fact) => `- ${fact.fact}`);
    sections.push(
      `[الشركة] حقائق الشركة، من مصدرها، ومتقولهاش غير لما السؤال عنها:\n${
        lines.join("\n")
      }`,
    );
  } else {
    dropped.push("company");
  }

  // The rule rides with a block, never on its own: an account with nothing to remember carries exactly
  // the messages it carries today, so a turn with no memory is byte for byte what it was before.
  //
  // The one exception is a turn whose write failed. That turn has something to say - that it did not
  // save - and it says it instead of the boundary rule, because "do not talk about the store" and
  // "say plainly that this is not saved" cannot both be in the same block.
  if (options.saveFailed) {
    sections.unshift(SAVE_FAILED_LINE);
  } else if (sections.length > 0) {
    sections.unshift(BOUNDARY_LINE);
  }
  // A read that failed is its own block, and it is never the empty account's block.
  //
  // It sits above the empty-account branch on purpose: a failed read has no sections, so that branch
  // would turn it into `null` - silence, which reads exactly like «he never told me that». And it
  // rides even when the turn also failed to save: one sentence says the store could not be read, the
  // other says what he just said was not written, and both are true at once.
  if (context.readFailed) {
    const failedHeader = options.surface
      ? `دي ذاكرة الحساب (${options.surface}).`
      : "دي ذاكرة الحساب.";
    const failedLines = options.saveFailed
      ? [SAVE_FAILED_LINE, MEMORY_UNAVAILABLE_LINE]
      : [MEMORY_UNAVAILABLE_LINE];
    return {
      block: `${failedHeader}\n${failedLines.join("\n")}`,
      included,
      dropped,
    };
  }

  // An account with no rows at all is told so, in one line, instead of being left to guess.
  //
  // Measured on 16 Dec on a19ed83e-5655-4750-87a3-abae91e2fe56, a brand-new account with zero rows:
  // «ابعتلي ملف PDF فيه كل حاجة عرفها عني» came back as a list of facts about that person - a
  // nickname, a rule about their name, a priority - and none of them exists in any row of any account.
  // The words appear nowhere in the database except in her own reply. Nothing was read from another
  // account and no file was produced: the turn was a plain chat turn, the block was null, and the ask
  // was for something to be written down about a person the account knows nothing about. A model given
  // an empty space and a request to fill it fills it; every other turn in that same conversation
  // answered «مفيش ذاكرة محفوظة عندك» only because the question asked for recall rather than output.
  //
  // The cost is real and it is the owner's call, not mine: a turn on an account with nothing now
  // carries this one line, where before it carried no memory block at all. The constraint it touches -
  // a turn with no memory answers exactly as it does today - was written to keep memory from changing
  // her replies, and this line exists to keep an empty account from inventing a person. It is reported
  // as a conflict rather than settled here.
  if (sections.length === 0) {
    const accountIsEmpty = context.person.length === 0 &&
      context.conversation.length === 0 &&
      (context.work?.entries?.length ?? 0) === 0 &&
      (context.work?.state?.length ?? 0) === 0 &&
      context.company.length === 0 &&
      context.self.length === 0;
    if (accountIsEmpty) return { block: NOTHING_RECORDED_BLOCK, included, dropped };
    return { block: null, included, dropped };
  }

  // Shorter, and it says the one thing that matters: use what the question needs. Measured on 16 Dec
  // the old header cost 105 characters on every memory turn to repeat what the prompt already says.
  const header = options.surface
    ? `دي ذاكرة الحساب (${options.surface}). استخدمي اللي يخص السؤال بس.`
    : "دي ذاكرة الحساب. استخدمي اللي يخص السؤال بس.";

  let block = `${header}\n${sections.join("\n\n")}`;
  if (block.length > maxChars) {
    block = `${block.slice(0, maxChars - 1).trimEnd()}…`;
  }
  return { block, included, dropped };
}

/**
 * Does the account already know the answer to this message?
 *
 * The failure this exists to stop: «إيه أخبار مقابلة الشغل؟» on an account that has
 * «معايا مقابلة شغل يوم الأحد الساعة ١١ الصبح» in its memory. The word «أخبار» puts the
 * turn on the live-search route, and a turn on that route answers from what it searched -
 * «مفيش أخبار محددة عن مقابلة شغل ليك في المصادر اللي طلعت». A personal fact must answer
 * before a search does, whatever the phrasing.
 *
 * Asked before the route is chosen, so it is one boolean from one table and not the whole
 * context read. A failed read answers false: a search that should not have happened is a
 * worse answer than a search that did, but neither is worth failing the turn over.
 */
export async function personalMemoryAnswers(
  supabase: any,
  userId: string,
  query: string,
): Promise<boolean> {
  const text_ = text(query, 500);
  if (!userId || text_.length < 3) return false;
  try {
    const { data, error } = await supabase.rpc("suly_memory_person_match", {
      p_user_id: userId,
      p_query: text_,
    });
    if (error) throw new Error(error.message);
    return data === true;
  } catch (error) {
    console.warn("Could not check the account memory before searching:", error instanceof Error ? error.message : String(error));
    return false;
  }
}

export interface WorkFixInput {
  title: string;
  area?: string | null;
  symptom?: string | null;
  cause?: string | null;
  fix?: string | null;
  rule?: string | null;
  state?: "open" | "fixed" | "reverted" | "watching";
  commitRef?: string | null;
  deploySlug?: string | null;
  deployVersion?: number | null;
  files?: string[] | null;
  tags?: string[] | null;
  project?: string;
}

/** One call per fix. The deploy script calls it, so the record is written by the work. */
export async function recordWorkFix(
  supabase: any,
  input: WorkFixInput,
): Promise<string | null> {
  const title = text(input.title, 300);
  if (title.length < 4) return null;
  try {
    const { data, error } = await supabase.rpc("suly_work_record", {
      p_title: title,
      p_area: input.area ? text(input.area, 40) : null,
      p_symptom: input.symptom ? text(input.symptom, 800) : null,
      p_cause: input.cause ? text(input.cause, 800) : null,
      p_fix: input.fix ? text(input.fix, 800) : null,
      p_rule: input.rule ? text(input.rule, 800) : null,
      p_state: input.state ?? "fixed",
      p_commit_ref: input.commitRef ? text(input.commitRef, 40) : null,
      p_deploy_slug: input.deploySlug ? text(input.deploySlug, 40) : null,
      p_deploy_version: input.deployVersion ?? null,
      p_files: input.files ?? null,
      p_tags: input.tags ?? null,
      p_project: input.project ?? "solina",
    });
    if (error) throw new Error(error.message);
    return typeof data === "string" ? data : null;
  } catch (error) {
    console.warn(
      "Could not record the work row:",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

export async function setWorkState(
  supabase: any,
  input: {
    area: string;
    currentState: string;
    openItems?: string[] | null;
    updatedBy?: string | null;
    project?: string;
  },
): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("suly_work_state_set", {
      p_area: text(input.area, 40),
      p_current_state: text(input.currentState, 600),
      p_open_items: input.openItems ?? null,
      p_updated_by: input.updatedBy ?? null,
      p_project: input.project ?? "solina",
    });
    if (error) throw new Error(error.message);
    return data === true;
  } catch (error) {
    console.warn(
      "Could not record where the work got to:",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}

/**
 * A commit subject and body, read into a work row: `fix(telegram): ...` names the area,
 * a `Rule:` trailer is the rule it produced, and the body's first paragraph is the cause.
 * This is what makes the log automatic - the deploy script feeds it the commit.
 */
export function workFixFromCommit(
  message: string,
  meta: {
    commitRef?: string | null;
    deploySlug?: string | null;
    deployVersion?: number | null;
  } = {},
): WorkFixInput | null {
  const lines = String(message ?? "").split(/\r?\n/);
  const subject = text(lines[0], 300);
  if (subject.length < 6) return null;
  const head = /^([a-z]+)(?:\(([^)]+)\))?!?:\s*(.+)$/i.exec(subject);
  const area = head?.[2] ? text(head[2], 40) : null;
  const title = head?.[3] ? text(head[3], 300) : subject;
  const body = lines.slice(1).join("\n");
  const rule = /^\s*Rule:\s*(.+)$/im.exec(body)?.[1];
  const causeLine = body
    .split(/\n\s*\n/)
    .map((paragraph) => text(paragraph, 400))
    .find((paragraph) => paragraph.length > 12 && !/^Rule:/i.test(paragraph));
  return {
    title,
    area,
    cause: causeLine ?? null,
    rule: rule ? text(rule, 800) : null,
    commitRef: meta.commitRef ?? null,
    deploySlug: meta.deploySlug ?? null,
    deployVersion: meta.deployVersion ?? null,
  };
}

// الركن الهادي — the part that is not rules: what she remembers, and how she says it.
//
// The mockups made one thing clear and it is the thing this file is for: the memory is a single
// short line in her voice, never a history panel. So everything here turns stored results into one
// sentence a friend would actually say, and nothing here ever lists a table.
//
// It is pure too. Time arrives as an argument, so "امبارح" is a fact about the clock the caller
// hands in, not about when the test happened to run.

export type GameId = "tawla" | "four" | "xo";
export type Result = "you" | "her" | "draw";

export interface CornerGame {
  game: GameId;
  result: Result;
  pointsYou: number;
  pointsHer: number;
  playedAt: string; // ISO
  seconds: number;
}

export interface GameInfo {
  id: GameId;
  name: string;
  /** What the row under the table says. */
  blurb: string;
  /** A turn or two, so nobody has to learn a new game at 1am. */
  howTo: string;
}

export const GAMES: GameInfo[] = [
  {
    id: "tawla",
    name: "طاولة",
    blurb: "اللعبة اللي بنلعبها بقالنا وقت",
    howTo: "الزهر بيحدد خطوتك. اضغط حجرك، وبعدها النقطة اللي هتنزل عليها.",
  },
  {
    id: "four",
    name: "أربعة في صف",
    blurb: "سريعة، وبتخلص في دقايق",
    howTo: "اختار عمود، والحجر ينزل تحت. أول واحد يعمل أربعة في صف يكسب.",
  },
  {
    id: "xo",
    name: "إكس أو",
    blurb: "أسرع لعبة في الركن",
    howTo: "تسع خانات. اللي يعمل تلاتة في صف الأول يكسب.",
  },
];

export function gameInfo(id: GameId): GameInfo {
  return GAMES.find((g) => g.id === id) ?? GAMES[0];
}

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** Every number a person reads on this surface is in Arabic-Indic digits, like the mockups. */
export function ar(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);
}

/** "٤٠ دقيقة", "ساعة و٣٧ دقيقة", "ساعتين و٧ دقايق". */
export function durationWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h === 0 ? "" : h === 1 ? "ساعة" : h === 2 ? "ساعتين" : `${ar(h)} ساعات`;
  const mins = m === 0 ? "" : m === 1 ? "دقيقة" : m === 2 ? "دقيقتين" : `${ar(m)} دقيقة`;
  return [hours, mins].filter(Boolean).join(" و") || "دقيقة";
}

/** Cairo's calendar day for an instant, as yyyy-mm-dd, so "امبارح" means his yesterday. */
export function cairoDay(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function cairoClock(iso: string): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d).split(":");
  const h = Number(parts[0]);
  const m = parts[1];
  const suffix = h < 12 ? "الصبح" : h < 16 ? "الضهر" : h < 19 ? "العصر" : "بالليل";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${ar(hour12)}:${ar(Number(m))} ${suffix}`;
}

/** "النهاردة" · "امبارح" · "أول امبارح" · "من ٣ أيام". */
export function dayWords(iso: string, now: Date): string {
  const days = daysBetween(cairoDay(iso), cairoDay(now));
  if (days <= 0) return "النهاردة";
  if (days === 1) return "امبارح";
  if (days === 2) return "أول امبارح";
  if (days < 7) return `من ${ar(days)} أيام`;
  if (days < 14) return "الأسبوع اللي فات";
  return `من ${ar(Math.round(days / 7))} أسابيع`;
}

function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

function scoreLine(g: CornerGame): string {
  const you = g.pointsYou;
  const her = g.pointsHer;
  return `${ar(you)}–${ar(her)}`;
}

/**
 * The one line under her message. It is the whole memory of the corner as far as the person can
 * see: what was played, who won, and an offer — never a list.
 */
export function memoryLine(games: CornerGame[], now: Date): string {
  const played = games.slice().sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
  if (played.length === 0) return "لسه مفيش نتايج بينا. أول لعبة هتبقى هي البداية.";

  const last = played[0];
  const when = dayWords(last.playedAt, now);
  const name = gameInfo(last.game).name;
  const lastTwo = played.slice(0, 2);
  const heWonBoth = lastTwo.length === 2 && lastTwo.every((g) => g.result === "you");

  if (last.result === "draw") {
    return `${when} خرجنا تعادل في ${name}. عايز نكسرها؟`;
  }
  if (last.result === "her") {
    if (heWonBoth) return `${when} كسبتني ${scoreLine(last)} في ${name}. مش هسيبها كده.`;
    return `${when} كسبتك ${scoreLine(last)} في ${name}. تحب تاخد حقك الليلة؟`;
  }
  if (heWonBoth) return `كسبتني مرتين ورا بعض في ${name}. أنا مستنية أرجع.`;
  return `${when} كسبتني ${scoreLine(last)} في ${name}. عايز تكررها؟`;
}

/** "آخر مرة قعدنا: امبارح ١١:٤٠ بالليل، وقعدنا ٤٠ دقيقة." */
export function lastSessionLine(games: CornerGame[], now: Date): string {
  const played = games.slice().sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
  if (played.length === 0) return "";
  const last = played[0];
  const minutes = Math.max(1, Math.round(last.seconds / 60));
  return `آخر مرة قعدنا: ${dayWords(last.playedAt, now)} ${cairoClock(last.playedAt)}، وقعدنا ${durationWords(minutes)}.`;
}

export interface SessionScore {
  you: number;
  her: number;
  games: number;
}

/** Today's points, which is the "إنت ٢ · أنا ١" beside the title. */
export function todayScore(games: CornerGame[], now: Date): SessionScore {
  const today = cairoDay(now);
  const todays = games.filter((g) => cairoDay(g.playedAt) === today);
  return {
    you: todays.reduce((n, g) => n + g.pointsYou, 0),
    her: todays.reduce((n, g) => n + g.pointsHer, 0),
    games: todays.length,
  };
}

export function scoreLineFor(score: SessionScore): string {
  if (score.games === 0) return "مفيش لعب النهاردة";
  return `إنت ${ar(score.you)} · أنا ${ar(score.her)}`;
}

/**
 * One line for the conversation itself: the corner has to reach the bot, not only its own page.
 * It is written for a model to read, so it says what happened and asks for restraint.
 */
export function cornerContextLine(games: CornerGame[], now: Date): string {
  const played = games.slice().sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
  if (played.length === 0) return "";
  const last = played[0];
  const name = gameInfo(last.game).name;
  const who = last.result === "you" ? "هو كسب" : last.result === "her" ? "هي كسبت" : "تعادلوا";
  const score = scoreLine(last);
  const today = todayScore(games, now);
  const todayPart = today.games > 0
    ? `النهاردة: ${ar(today.games)} جلسات، النتيجة ${ar(today.you)}–${ar(today.her)}.`
    : "";
  return `الركن الهادي: آخر لعبة ${name} ${dayWords(last.playedAt, now)}، ${who} ${score}. ${todayPart} ` +
    "لو الكلام دخل في اللعب أو التسلية اذكرها مرة واحدة بلطف من غير ما تعيدها، ومتقولهاش من غير مناسبة.";
}

// ---------------------------------------------------------------------------------------------
// The film shelf.
//
// Run times here were read from Wikidata (property P2047) rather than remembered, because a wrong
// duration is the kind of small wrong fact that makes a friend feel like a brochure. The shelf is
// ours and small on purpose: three choices, one already chosen, and no pretending we have a player
// we do not have.

export interface Film {
  id: string;
  title: string;
  minutes: number;
  mood: "هادي" | "خفيف" | "مشوق" | "كلاسيكي";
  /** One honest line about why it is on the shelf. */
  why: string;
}

export const FILMS: Film[] = [
  { id: "casablanca", title: "كازابلانكا", minutes: 102, mood: "كلاسيكي", why: "لو عايز حاجة قديمة ولسه بتوجع" },
  { id: "before-sunrise", title: "قبل الشروق", minutes: 97, mood: "هادي", why: "كلام كتير ومشاهد قليلة، ومفيش فيها زعل" },
  { id: "little-miss-sunshine", title: "ليتل ميس سانشاين", minutes: 98, mood: "خفيف", why: "عيلة ملخبطة وضحك من غير أي مجهود" },
  { id: "grand-budapest", title: "فندق بودابست الكبير", minutes: 99, mood: "خفيف", why: "ألوان وضحك، ومناسب لو دماغك تعبانة" },
  { id: "inception", title: "استهلال", minutes: 148, mood: "مشوق", why: "لو عايز حاجة تشغّل دماغك وتنسيك اليوم" },
  { id: "lost-in-translation", title: "ضائع في الترجمة", minutes: 97, mood: "هادي", why: "هادي وحزين شوية، وبينفع لوحدك" },
  { id: "social-network", title: "الشبكة الاجتماعية", minutes: 121, mood: "مشوق", why: "كلام سريع وناس بتبني حاجة من ولا حاجة" },
  { id: "whiplash", title: "ويبلاش", minutes: 106, mood: "مشوق", why: "مشوق ومتوتر، متشوفهوش قبل النوم" },
  { id: "arrival", title: "الوافد", minutes: 116, mood: "مشوق", why: "هادي في أوله وبيفضل معاك بعد ما يخلص" },
  { id: "perfect-days", title: "أيام مثالية", minutes: 123, mood: "هادي", why: "مفيش فيه حاجة تحصل، وده اللي حلو فيه" },
];

export interface FilmProposal {
  films: Film[];
  chosen: Film;
  line: string;
}

/**
 * Three films, one chosen. When the last game was a loss for him she picks something lighter; when
 * he won she is happy to put something heavier on.
 */
export function proposeFilms(games: CornerGame[], rng: () => number): FilmProposal {
  const last = games.slice().sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt))[0];
  const lighter = last?.result === "you";
  const pool = FILMS.filter((f) => (lighter ? f.mood === "خفيف" || f.mood === "هادي" : true));
  const start = Math.floor(rng() * pool.length);
  const picks: Film[] = [];
  for (let i = 0; i < 3; i++) picks.push(pool[(start + i * 3) % pool.length]);
  const unique = [...new Map(picks.map((f) => [f.id, f])).values()];
  while (unique.length < 3) {
    const extra = FILMS[Math.floor(rng() * FILMS.length)];
    if (!unique.some((f) => f.id === extra.id)) unique.push(extra);
  }
  const chosen = unique[Math.floor(rng() * unique.length)];
  const line = `فيه فيلم ${chosen.mood}، ${durationWords(chosen.minutes)}. تحب نتفرجه سوا؟`;
  return { films: unique.slice(0, 3), chosen, line };
}

/** Points a finished game is worth to whoever won it. */
export function pointsFor(result: Result, multiplier: 1 | 2 | 3): { you: number; her: number } {
  if (result === "you") return { you: multiplier, her: 0 };
  if (result === "her") return { you: 0, her: multiplier };
  return { you: 0, her: 0 };
}

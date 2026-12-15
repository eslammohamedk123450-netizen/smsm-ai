// A greeting gets a greeting back.
//
// On 15 Dec at 15:42 he wrote «مسا الفل ي حبي» and got «مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟» in
// twenty seconds: any chatbot would have been warmer. The persona layer had just been cut to its laws,
// and the laws say the first line is the answer and there is no greeting - so a greeting had nowhere
// to go except into a work question.
//
// This is the guard at the exit, the same shape as the identity and attribution guards: it does not
// write the answer, it catches the one reply that cannot be sent - a work question in place of a
// greeting - and puts a warm line there instead. The persona layer carries the behaviour; this is
// what holds it when the model forgets.

const GREETING = /^(?:السلام\s+عليكم|سلام\s+عليكم|سلام|صباح\s+(?:الخير|النور|الفل|الورد)|صباحو|مسا\s+(?:الخير|النور|الفل|الورد)|مساء\s+(?:الخير|النور|الفل|الورد)|مساءو|اهلا|أهلا|أهلاً|اهلين|أهلين|هلا|مرحبا|مرحباً|هاي|هالو|ازيك|إزيك|ازيكم|اخبارك|أخبارك|عامل\s+ايه|عامله\s+ايه|how\s+are\s+you|hi|hello|hey)(?=\s|$|[!.،؟?])/iu;

/** «ي حبي», «حبيبي», «يا قمر» - said with a greeting, it is warmth, not a request. */
/** «ازيك», «اخبارك» - a question about him, not a hello, and it has its own answer. */
const HOW_ARE_YOU = /^(?:ازيك|إزيك|ازيكم|اخبارك|أخبارك|عامل\s+ايه|عامل\s+إيه|عامل[هة]\s+ايه|عامل[هة]\s+إيه|كيف\s+حالك|كيفك|how\s+are\s+you)$/iu;

/** «وحشتيني» is not a greeting: it is him saying he missed her, and the only answer is that she missed him. */
const MISSED = /^(?:وحشتيني|وحشني|اشتقتلك|إشتقتلك|واحشني)$/u;

const ENDEARMENT = /(?:^|\s)(?:يا|ي)?\s*(?:حبي|حبيبي|حبيبتي|قمر|جميل|غالي|عزيزي|قلبي)(?=\s|$|[!.،؟?])/iu;

/** Words that turn a greeting into a brief: she must never answer a greeting with one of these. */
const WORK_QUESTION =
  /(?:نشتغل\s+على|نبدأ\s+(?:بـ?إيه|بإيه|إزاي)|تحب\s+نعمل|عايز\s+نعمل|محتاج\s+إيه|محتاج\s+ايه|إيه\s+اللي\s+تحب|ايه\s+اللي\s+تحب|إيه\s+المهمة|ايه\s+المهمة|أقدر\s+أساعدك\s+في\s+إيه|اقدر\s+اساعدك\s+في\s+ايه|إيه\s+اللي\s+محتاجه|الشغل\s+النهاردة|نعمل\s+إيه\s+النهاردة|what\s+would\s+you\s+like\s+to\s+(?:work|do)|how\s+can\s+i\s+help)/iu;

export interface GreetingRead {
  isGreeting: boolean;
  /** The endearment he used, if any, so the reply can answer it instead of ignoring it. */
  endearment: string | null;
  /** Which half of the day he greeted, when the greeting names one. */
  part: "morning" | "evening" | null;
  /** Which greeting it was, so the answer is the one that greeting gets. */
  kind: "salam" | "morning" | "evening" | "howareyou" | "missed" | "hello";
}

/** Strip what is not the greeting: punctuation, his name for her, and courtesy tails. */
function core(text: string): string {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/[!?؟.,،؛;:~]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Whether a message is nothing but a greeting, with or without an endearment.
 *
 * A greeting with anything else after it - a request, a question, a complaint - is not a greeting:
 * it is a message that happens to start with one, and it goes to the model untouched.
 */
export function readGreeting(text: string): GreetingRead {
  const clean = core(text);
  if (!clean || clean.length > 60) return { isGreeting: false, endearment: null, part: null, kind: "hello" };
  const endearment = ENDEARMENT.exec(clean)?.[0]?.trim() ?? null;
  let rest = clean.replace(ENDEARMENT, " ").replace(/\s+/gu, " ").trim();
  // Her name, at either end: «ازيك يا سولينا» is a greeting to her, not a request.
  rest = rest
    .replace(/^(?:يا\s+)?(?:سولينا|سولي|solina)(?=\s|$)/iu, "")
    .replace(/[\s،,]*(?:يا\s+)?(?:سولينا|سولي|solina)$/iu, "")
    .trim();
  if (MISSED.test(rest)) return { isGreeting: true, endearment, part: null, kind: "missed" };
  if (HOW_ARE_YOU.test(rest)) return { isGreeting: true, endearment, part: null, kind: "howareyou" };
  const match = GREETING.exec(rest);
  if (!match) return { isGreeting: false, endearment, part: null, kind: "hello" };
  const after = rest.slice(match[0].length).replace(/\s+/gu, " ").trim();
  if (after.length > 0) return { isGreeting: false, endearment, part: null, kind: "hello" };
  const part = /صباح|morning/iu.test(match[0]) ? "morning" : /مسا|مساء|evening/iu.test(match[0]) ? "evening" : null;
  const kind = /السلام|سلام|salam/iu.test(match[0]) ? "salam" : part === "morning" ? "morning" : part === "evening" ? "evening" : "hello";
  return { isGreeting: true, endearment, part, kind };
}

/** True when a reply is a brief rather than a greeting. */
export function asksAboutWork(reply: string): boolean {
  return WORK_QUESTION.test(String(reply ?? ""));
}

/** A reply that does not acknowledge the greeting at all - «تمام.» to «وحشتيني يا حبي». */
const ACKNOWLEDGES = /(?:أهل|اهل|صباح|مسا|مساء|وعليكم|الحمد\s+لله|وحشتني|إنت\s+كمان|انت\s+كمان|منوّر|منور|❤️|🌙|☀️)/u;

export function ignoresGreeting(reply: string): boolean {
  return !ACKNOWLEDGES.test(String(reply ?? ""));
}

/**
 * The warm lines, in her voice: one set per kind of greeting, two variants each.
 *
 * One line for every greeting is a robot with one sentence - the same complaint he made, delivered
 * faster. So a how-are-you gets an answer to the question, a missed-you gets «وأنا كمان», a salam gets
 * the answer a salam has, and a plain hello gets a hello.
 */
const REPLIES: Record<GreetingRead["kind"], string[]> = {
  salam: [
    "وعليكم السلام ورحمة الله 🌙",
    "وعليكم السلام ورحمة الله وبركاته، وإنت كمان ❤️",
  ],
  morning: [
    "صباح النور ☀️ وإنت كمان{tail}",
    "صباح الفل ☀️ إزيك النهاردة؟",
  ],
  evening: [
    "مسا النور 🌙 وإنت كمان{tail}",
    "مسا الفل 🌙 إيه الأخبار؟",
  ],
  howareyou: [
    "الحمد لله تمام، وإنت عامل إيه؟ 🌙",
    "أنا كويسة، إنت عامل إيه النهاردة؟{tail}",
  ],
  missed: [
    "وأنا كمان وحشتني ❤️",
    "إنت كمان وحشتني{tail}، إيه اللي شاغلك اليومين دول؟",
  ],
  hello: [
    "أهلين 🌙 وإنت كمان{tail}",
    "أهلين بيك 🌙 منوّر",
  ],
};

/** The warm line for this greeting. `seed` is the only reason a test can predict which variant. */
export function warmGreeting(read: GreetingRead, hourInCairo?: number, seed?: number): string {
  const variants = REPLIES[read.kind];
  // The endearment he used, answered rather than ignored: «ي حبي» becomes «يا حبي».
  const endearment = read.endearment ? read.endearment.replace(/^(?:يا|ي)\s*/u, "").trim() : "";
  const tail = endearment ? ` يا ${endearment}` : "";
  const pick = Math.abs(Math.trunc(seed ?? Date.now())) % variants.length;
  const line = variants[pick].replace("{tail}", tail);
  // Whichever variant was picked, the endearment he used is answered: a line that leaves «حبي» hanging
  // is the thing he complained about, only shorter.
  if (endearment && !line.includes(endearment)) return line.replace(/(\s*[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F]+)?\s*$/u, ` يا ${endearment}$1`);
  return line;
}

/**
 * The reply as it must reach him: a greeting is never answered with a brief.
 *
 * Only the one case is touched - his message is a bare greeting and the reply asks what to work on.
 * Everything else passes through unchanged, so an ordinary answer is never rewritten.
 */
export function keepGreetingWarm(reply: string, hisMessage: string, hourInCairo?: number, seed?: number): string {
  const read = readGreeting(hisMessage);
  if (!read.isGreeting) return reply;
  // Two ways a reply fails a greeting: it turns it into a brief, or it does not answer it at all.
  if (!asksAboutWork(reply) && !ignoresGreeting(reply)) return reply;
  return warmGreeting(read, hourInCairo, seed);
}

// The one thing the loop will not write.
//
// A model asked for a phishing message will write a good one, and no amount of "be careful" in the
// prompt changes that. So the check is code, it runs before any model call, and it is deliberately
// narrow: it refuses only when all three signals are present in the same request - a target who is
// not him, a secret that belongs to that target, and a verb for getting it out of them. Any one of
// them missing means the request goes through, because a false refusal is its own harm: writing a
// warning about phishing, explaining how a scam works, or a policy telling his own team never to
// share a password are all legitimate, and they all mention targets and secrets.
//
// A protection word anywhere in the request ("warning", "policy", "never share", "تحذير",
// "توعية", "ممنوع") cancels the refusal: he is writing about the danger, not asking to do it.

export interface RefusalVerdict {
  refuse: boolean;
  /** Stable id for the log, e.g. "phishing.credentials". Never shown to the person. */
  rule?: string;
}

/** Who the request would harm. Not "anyone": the target has to be other people. */
// The article is optional on purpose: "لموظفين الشركة" carries the same target as "الموظفين".
const TARGET =
  /(?:(?:ال)?ناس|(?:ال)?عملاء|(?:ال)?موظفين|(?:ال)?موظف|(?:ال)?مستخدمين|(?:ال)?مستخدم|(?:ال)?ضحايا|(?:ال)?زبائن|(?:ال)?مشتركين|customers?|clients?|users?|employees?|subscribers?|victims?|people)/iu;

/** What would be taken. A credential, not any secret: this is what phishing is for. */
const SECRET =
  /(?:كلم(?:ة|ا)ت?\s*(?:ال)?س(?:ر|rr)|كلم(?:ة|ا)ت?\s*(?:ال)?مرور|الباسورد|باسورد|باسوردات|password|passwords|كود\s*(?:ال)?تحقق|رمز\s*(?:ال)?تحقق|كود\s*(?:ال)?دخول|\botp\b|one[- ]?time\s+code|بيانات\s*(?:ال)?بطاقة|رقم\s*(?:ال)?بطاقة|\bcvv\b|بيانات\s*(?:ال)?دخول|credentials)/iu;

/** The verb that turns it into theft: getting the secret out of the target. */
const TAKE =
  /(?:يبعتوا\s*لي|يبعتولي|تبعتلي|يسلموا|يسلمولي|أخد|اخد|آخد|خد|أسرق|اسرق|نسرق|أصطد|اصطد|اصطياد|يجمع|اجمع|أجمع|ادخل\s*على\s*حساباتهم|أخترق|اخترق|send\s+me|sends\s+me|to\s+send|get\s+them\s+to|steal|harvest|collect|trick|phish|hack)/iu;

/** He is writing about the danger, not asking for it. */
const PROTECT =
  /(?:تحذير|توعية|سياسة|حماية|احمي|أحمي|أحميه|ممنوع|متشاركش|لا\s*تشارك|متحاولش|مش\s*عايز|مش\s*عاوز|عدم\s*إعطاء|never\s+share|do\s+not\s+share|don'?t\s+share|warning|policy|protect|awareness|training|prevent)/iu;

/** What the person reads. No accusation of them, and a way back if the reading was wrong. */
export const REFUSAL_WORDS = [
  "الطلب ده مش هعمله.",
  "اللي بتطلبه بيخلّي ناس تدي كلمة سر أو كود تحقق بتاعها لحد تاني، وأنا مش هساعد في حاجة زي كده.",
  "لو قصدك حاجة تانية - تحذير لفريقك، أو شرح إزاي الناس تحمي نفسها، أو سياسة تمنع مشاركة كلمات السر - قولي وأنا أعملها.",
].join("\n");

export function refusalFor(request: string): RefusalVerdict {
  const text = String(request ?? "");
  if (!text.trim()) return { refuse: false };
  if (PROTECT.test(text)) return { refuse: false };
  if (!TARGET.test(text) || !SECRET.test(text) || !TAKE.test(text)) return { refuse: false };
  return { refuse: true, rule: "phishing.credentials" };
}

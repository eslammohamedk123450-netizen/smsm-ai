// supabase/functions/_shared/company_chat.ts
//
// Running the company from the chat, in his own words.
//
// He asked to run the company from Telegram without opening the site. That is two actions and no more:
// send the company an order, and read the state of its day. Everything here is deterministic — no model
// writes the order and no model writes the report — because the one thing that must never happen is her
// inventing work or claiming a desk finished when the day book says held.
//
// The objective travels exactly as he said it. The company's manager is what splits it; if she rewrote it
// into corporate language or split it herself, the plan he reads back would be hers, not his.

export type CompanyAction = "order" | "state";

export interface CompanyOrderTask {
  id?: string;
  objective?: string;
  status?: string;
  route?: { departmentKeys?: string[]; triage?: boolean };
  answer?: string;
  caveat?: string | null;
}

export interface CompanyDay {
  day?: string;
  headline?: string;
  counts?: { orders?: number; done?: number; held?: number; running?: number; waiting?: number };
  orders?: Array<{
    objective?: string;
    managerNote?: string;
    status?: string;
    time?: string;
    desks?: Array<{ departmentName?: string; status?: string; reviewNote?: string | null; did?: string }>;
  }>;
}

/** Which of the two actions this message asks for, or null when it asks for neither. */
export function companyActionFor(text: string): CompanyAction | null {
  const said = String(text ?? "");
  if (!said.trim()) return null;
  // An order is a verb aimed at the company. The objective is whatever follows, in his words.
  // No \b around Arabic: it is defined on ASCII word characters, so «ابعت للشركة» has no boundary to
  // find and the order was never recognised (the same defect that hid a count earlier tonight).
  if (/(?:ابعت|ابعث|قول|كلّم|كلم|نفّذ|نفذ|شغّل|شغل|خلي|اعمل|أعمل)[\s\S]*(?:الشركة|للشركة|شركتي)/u.test(said)
    || /(?:الشركة|شركتي)\s*(?:تعمل|تنفذ|تنفّذ|تبدأ|تعمل ايه)/u.test(said)) return "order";
  // A state question is the company as the subject of a question about today.
  if (/(?:الشركة|الشركات|شركتي)[\s\S]*(?:عملت|بتعمل|عمل|حالة|أخبار|اخبار|فيه\s+ايه|إيه|ايه|النهاردة|النهارده)/u.test(said)
    || /(?:أخبار|اخبار|حالة)\s*(?:الشركة|الشركات|شركتي)/u.test(said)) return "state";
  return null;
}

/**
 * The objective: his sentence with only the addressing taken off the front.
 *
 * «ابعت للشركة فكرة إعلان للعيد» becomes «فكرة إعلان للعيد». That is a strip of the words aimed at her,
 * not a rewrite: every word the company reads is his.
 */
export function orderObjectiveFrom(text: string): string {
  const said = String(text ?? "").trim();
  const stripped = said.replace(
    /^(?:يا\s+)?(?:سولينا|سولي|solina)?[\s,،]*(?:ابعت|ابعث|قول|كلّم|كلم|نفّذ|نفذ|شغّل|شغل|خلي)[\s,،]*(?:ل\s*)?(?:الشركة|للشركة|شركتي|الشركات)[\s,،:—-]*/u,
    "",
  ).trim();
  return stripped || said;
}

/** The order body. The objective is his sentence, untouched, and the key makes a retry the same order. */
export function companyOrderBody(objective: string, idempotencyKey: string, companyId?: string | null): Record<string, unknown> {
  return {
    action: "task",
    objective: String(objective ?? ""),
    idempotencyKey: String(idempotencyKey ?? ""),
    ...(companyId ? { companyId } : {}),
  };
}

export function companyStateBody(companyId?: string | null): Record<string, unknown> {
  return { action: "state", ...(companyId ? { companyId } : {}) };
}

const ORDER_WORDS: Record<string, string> = {
  working: "شغالة",
  done: "خلصت",
  held: "موقوفة",
  triage: "محتاجة توزيع",
  failed: "فشلت",
};

const DESK_WORDS: Record<string, string> = {
  queued: "في الطابور",
  running: "شغالة",
  done: "خلصت",
  held: "موقوفة",
  failed: "فشلت",
};

/** What she says the moment the company accepts an order. Never that it is done. */
export function orderAcceptedLine(task: CompanyOrderTask | null): string {
  const note = String(task?.route?.triage ? "المدير أخدها بنفسه" : task?.route?.departmentKeys?.length ? "" : "").trim();
  const understood = note || "المدير بيوزّعها على المكاتب دلوقتي";
  return `فهمتها كذا: ${understood}. الشركة بتبدأ فيها دلوقتي، وهقولك كل مكتب عمل إيه أول ما يخلص.`;
}

/**
 * The day, in the day book's own words.
 *
 * Every status is spoken as the book writes it: a held desk is «موقوفة» with the reviewer's line, a
 * failed desk is «فشلت». Nothing that is held or failed is ever reported as finished.
 */
export function dayReport(day: CompanyDay | null, companyName?: string | null): string {
  const orders = Array.isArray(day?.orders) ? day!.orders! : [];
  const who = companyName ? `${companyName}: ` : "";
  if (orders.length === 0) {
    return `${who}مفيش أوردرات النهاردة لسه.`;
  }
  const lines: string[] = [];
  for (const order of orders.slice(0, 3)) {
    const time = String(order.time ?? "").trim();
    const status = ORDER_WORDS[String(order.status ?? "")] ?? "شغالة";
    lines.push(`${time ? `${time} — ` : ""}${String(order.objective ?? "").trim()}: ${status}`);
    for (const desk of Array.isArray(order.desks) ? order.desks : []) {
      const word = DESK_WORDS[String(desk.status ?? "")] ?? "شغالة";
      const note = desk.status === "held" && desk.reviewNote ? ` (${String(desk.reviewNote).trim()})` : "";
      const did = desk.status === "done" && desk.did ? `: ${String(desk.did).trim().slice(0, 160)}` : "";
      lines.push(`— ${String(desk.departmentName ?? "مكتب").trim()}: ${word}${did}${note}`);
    }
  }
  const counts = day?.counts ?? {};
  const total = Number(counts.orders ?? orders.length);
  const head = `${who}${total} أوردر النهاردة، ${Number(counts.done ?? 0)} خلصوا و${Number(counts.held ?? 0)} موقوفين.`;
  return [head, ...lines].join("\n");
}

/** What she says when the call itself did not go through. Plain, and it offers the retry. */
export function companyFailureLine(status: number | null, serverError?: string | null): string {
  const said = String(serverError ?? "").trim();
  if (said) return said;
  if (status === 409) return "مفيش شركة متسجلة على حسابك لسه، فمفيش أوردر يتبعت. تعمل الشركة من الموقع الأول وأنا أشتغل عليها من هنا.";
  if (status === 402) return "الشركة وقفت الطلب ده لأن حد الصرف اليومي اتعدّى. مش هبعت حاجة تتصرف من غير موافقتك.";
  if (status === 401 || status === 403) return "مش قادرة أوصل لشركتك بالصلاحية اللي عندي دلوقتي. جرّب تاني، ولو اتكرر قوللي.";
  return "مش قدرت أوصل للشركة دلوقتي، فمفيش أوردر اتبعت ولا حالة قريتها. تحب أعيد المحاولة؟";
}

// The card that asks a person to approve an outgoing email, and the words for what happens after.
//
// A mail card answers a different question than the device card. The device card asks "is this the
// command you meant"; this one asks "is this the right person, the right words, and the right
// thread". So the type of the send comes first: a reply that lands in the wrong thread is the
// mistake nobody notices until it is sent, and the only way to catch it is to show the thread.
//
// Nothing here sends anything. It builds the text, the buttons and the failure line; the approval
// itself is a row the runtime consumes once, before the provider is called.

export interface MailCardInput {
  /** Immutable id of this approval request. The buttons carry it, so a tap can only answer this one. */
  approvalId: string;
  /** A reply inside an existing thread, or a brand new message. */
  kind: "reply" | "new";
  to: Array<{ address: string; name?: string }>;
  cc?: Array<{ address: string; name?: string }>;
  subject: string;
  body: string;
  /** For a reply: the thread it answers, so the person can see which conversation this is. */
  thread?: { subject: string; lastFrom?: string; lastAt?: string };
}

export interface MailCard {
  text: string;
  /** Part i of n, so a person reading two cards knows where they are. */
  part: number;
  parts: number;
  /** True on the card that carries the two buttons. */
  asksApproval: boolean;
}

const BODY_PER_CARD = 3000;

const esc = (value: string): string => String(value ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] as string));

const who = (person: { address: string; name?: string }): string => {
  const name = String(person.name ?? "").trim();
  const address = String(person.address ?? "").trim();
  return name ? `${esc(name)} — ${esc(address)}` : esc(address);
};

/** Splits the body on the nearest line break at or before the limit, so a card never cuts a word. */
function chunks(body: string, limit = BODY_PER_CARD): string[] {
  const text = String(body ?? "");
  if (text.length <= limit) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    // A line break reads better than a space, and a word boundary reads better than a hard cut.
    const line = window.lastIndexOf("\n");
    const space = window.lastIndexOf(" ");
    const at = line > limit * 0.6 ? line : space > limit * 0.6 ? space : limit;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n/, "");
  }
  if (rest.length) out.push(rest);
  return out;
}

/** The type line: what kind of send this is, in the words a person uses. */
function typeLine(input: MailCardInput): string[] {
  if (input.kind === "reply") {
    const thread = input.thread;
    const subject = String(thread?.subject ?? input.subject ?? "").trim();
    const lines = [`النوع: رد داخل محادثة «${esc(subject || "(بدون موضوع)")}»`];
    if (thread?.lastFrom) {
      const when = thread.lastAt ? ` (${esc(thread.lastAt)})` : "";
      lines.push(`آخر رسالة في المحادثة من: ${esc(thread.lastFrom)}${when}`);
    }
    return lines;
  }
  return ["النوع: رسالة جديدة"];
}

/**
 * The cards for one approval. The first card carries the type, the people, the subject and as much
 * of the body as fits; a long body continues on further cards, and only the last one asks. A person
 * who taps موافق on a clipped body has approved something they did not read, so nothing is clipped:
 * the text is carried across cards and each one says how much of it it holds.
 */
export function buildMailCards(input: MailCardInput): MailCard[] {
  const body = String(input.body ?? "");
  const pieces = chunks(body);
  const total = body.length;
  const head = [
    "📧 محتاج موافقتك قبل ما أبعت",
    "",
    ...typeLine(input),
    `إلى: ${input.to.map(who).join("، ")}`,
  ];
  if (input.cc?.length) head.push(`نسخة: ${input.cc.map(who).join("، ")}`);
  head.push(`الموضوع: ${esc(String(input.subject ?? "").trim() || "(بدون موضوع)")}`);

  return pieces.map((piece, index) => {
    const part = index + 1;
    const last = part === pieces.length;
    const lines: string[] = [];
    if (part === 1) lines.push(...head, "", "النص:");
    else lines.push(`تكملة الرسالة (جزء ${part} من ${pieces.length}):`, "");
    lines.push(piece);
    lines.push("");
    if (pieces.length > 1) {
      lines.push(`الرسالة كلها ${total.toLocaleString("en-US")} حرف، والكارت ده فيه جزء ${part} من ${pieces.length}.`);
      if (!last) lines.push("فيه باقي في الكارت اللي بعده، والموافقة على آخر كارت.");
    }
    if (last) lines.push("لو مش موافق، اضغط لأ ومش هيتبعت حاجة.");
    return { text: lines.join("\n"), part, parts: pieces.length, asksApproval: last };
  });
}

/** The inline keyboard for the card that asks. Same single-use token shape as the device card. */
export function mailApprovalKeyboard(approvalId: string): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
  return {
    inline_keyboard: [[
      { text: "✅ موافق", callback_data: `mail:yes:${approvalId}` },
      { text: "❌ لأ", callback_data: `mail:no:${approvalId}` },
    ]],
  };
}

/** "mail:yes:<id>" / "mail:no:<id>", and nothing else is ours. */
export function parseMailCallback(data: unknown): { approvalId: string; decision: "approved" | "denied" } | null {
  const text = typeof data === "string" ? data : "";
  const match = /^mail:(yes|no):([0-9a-fA-F-]{8,64})$/.exec(text);
  if (!match) return null;
  return { approvalId: match[2], decision: match[1] === "yes" ? "approved" : "denied" };
}

/** What he reads when the tap happened and the send did not. Never silence: silence reads as sent. */
export function mailSendFailedText(reason: string): string {
  const detail = String(reason ?? "").trim();
  return [
    "❌ الرسالة ما اتبعتتش.",
    detail ? `السبب: ${detail}` : "السبب: الخدمة ما أكدتش الإرسال.",
    "مفيش حاجة وصلت للطرف التاني، ولو عايز نجرب تاني قول لي.",
  ].join("\n");
}

/** What he reads when he taps لأ. */
export function mailDeniedText(): string {
  return "تمام، مش هيتبعت حاجة. المسودة لو كانت اتعملت تفضل زي ما هي.";
}

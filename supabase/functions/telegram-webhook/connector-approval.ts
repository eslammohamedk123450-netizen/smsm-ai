/**
 * The chat side of a connected-app write.
 *
 * A write the router stopped comes back with an approval envelope bound to that exact request and that
 * exact text. Until now the chat had nothing to press: on the only surface he has, a send or a company
 * order ended in a sentence asking for a confirmation that could not be given. This module is the card
 * and the two buttons, and the rules around them:
 *
 * - the payload that runs is the payload he approved, echoed back to the router unchanged;
 * - the binding is the router's (`isConnectorApprovalBoundToRequest`) and the claim is single-use in
 *   Postgres, so a double tap cannot write twice;
 * - identity never comes from the button: it carries yes/no and a request id, and who pressed it comes
 *   from the Telegram user through telegram_links. The row must belong to that same user.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long a stopped write stays pressable. After this the request is stale and must be asked again. */
export const CONNECTOR_APPROVAL_TTL_MS = 15 * 60 * 1000;

export interface ConnectorCallback {
  requestId: string;
  decision: "approved" | "denied";
}

/** "cap:yes:<id>" / "cap:no:<id>". Anything else is not ours. */
export function parseConnectorCallback(data: string | null | undefined): ConnectorCallback | null {
  if (!data) return null;
  const match = /^cap:(yes|no):([0-9a-f-]{36})$/i.exec(data.trim());
  if (!match || !UUID.test(match[2])) return null;
  return { requestId: match[2], decision: match[1].toLowerCase() === "yes" ? "approved" : "denied" };
}

/** The two buttons. Nothing but a decision and an id travels in them. */
export function connectorApprovalButtons(requestId: string) {
  return [
    { text: "موافق ✅", callbackData: `cap:yes:${requestId}` },
    { text: "لأ", callbackData: `cap:no:${requestId}` },
  ];
}

/** A typed «موافق» / «لأ», for when the buttons are missed or the message is forwarded. */
export function readTypedConnectorDecision(text: string | null | undefined): "approved" | "denied" | null {
  const clean = String(text ?? "").trim().replace(/[.!،؟?]+$/u, "");
  if (!clean || clean.length > 12) return null;
  if (/^(?:موافق|اوافق|أوافق|تمام\s+وافق|yes|ok|أكد|اكد)$/iu.test(clean)) return "approved";
  if (/^(?:لأ|لا|لأ\s+شكرا|الغاء|إلغاء|cancel|no)$/iu.test(clean)) return "denied";
  return null;
}

export interface ConnectorPreview {
  tool?: string;
  toolkit?: string;
  to?: string;
  recipient?: string;
  subject?: string;
  objective?: string;
  title?: string;
  [key: string]: unknown;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * What will happen, in plain Arabic, in one line.
 *
 * He reads this line and nothing else, so it names the thing and the person: a mail names the recipient
 * and the subject, a company order names the objective. No ids, no tool names, no payload.
 */
export function connectorPreviewLine(preview: ConnectorPreview | null | undefined, tool?: string): string {
  const value = preview ?? {};
  const toolkit = clean(value.toolkit) || clean(value.tool).split(".")[0] || "";
  const recipient = clean(value.to) || clean(value.recipient);
  const subject = clean(value.subject) || clean(value.title);
  const objective = clean(value.objective);
  if (objective) return `هيتعمل أوردر للشركة: «${objective}»`;
  if (recipient && subject) return `هيتعمل إيميل لـ ${recipient} بعنوان «${subject}»`;
  if (recipient) return `هيتعمل إيميل لـ ${recipient}`;
  if (subject) return `هيتعمل إيميل بعنوان «${subject}»`;
  if (toolkit === "gmail") return "هيتعمل إيميل في جيميلك";
  if (toolkit === "googledrive") return "هيتعمل تعديل في درايفك";
  if (toolkit === "github") return "هيتعمل تعديل على حسابك في GitHub";
  if (toolkit === "googlecalendar") return "هيتعمل تعديل في كالندر";
  return "هيتنفّذ إجراء في حساب متصل";
}

/** The card: what he already read, the plain line about what will happen, and the state it is in. */
export function connectorApprovalCard(content: string, preview: ConnectorPreview | null | undefined, tool?: string): string {
  const said = String(content ?? "").trim();
  return [
    said,
    "",
    connectorPreviewLine(preview, tool),
    "لسه ما اتنفّذش حاجة. موافق؟",
  ].filter((line, index) => !(index === 1 && !said)).join("\n").trim();
}

export const CONNECTOR_DENIED_WORDS = "تمام، مش هينفّذ حاجة. لو عايز تعدّل الطلب قوللي وأنا أعمله من جديد.";

export const CONNECTOR_STALE_WORDS = "الطلب ده قديم ومش هينفّذ دلوقتي. قوللي تاني وأنا أجهّزه من الأول.";

export const CONNECTOR_DONE_WORDS = "✅ اتنفّذ.";

/**
 * The press was answered, but the router did not say the write ran.
 *
 * This must not contain the done words: the review probe reads the card's own text, and a card that
 * still says "اتنفّذ" after a refused press is exactly the failure it was written to catch. The
 * sentence that says why is the one the router's answer already put in the chat.
 */
export const CONNECTOR_NOT_RUN_WORDS = "❌ ما حصلش تنفيذ للطلب ده، والسبب في الرسالة اللي فوق.";

/** Nothing came back to say either way. The card says unknown instead of guessing a success. */
export const CONNECTOR_UNKNOWN_WORDS = "❔ مش عارف إذا كان حصل تنفيذ ولا لأ.";

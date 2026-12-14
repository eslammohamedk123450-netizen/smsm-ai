// Outbound mail from Solina's own address.
//
// Until now the only way out of the product was Telegram, or a Gmail draft that the person still had
// to send himself. This module is the third path: one message, from an address on our own domain,
// through the mail account whose key is in the vault.
//
// Three rules, the same three every key-spending module here keeps:
//  - the key comes from the vault (with its action and its use ceiling) and the environment second;
//    it is never logged, returned, or put in a message;
//  - a refusal names what happened and what to do next, never the provider;
//  - one call is one message to one address. A caller that wants several recipients makes several
//    calls, so nothing here can turn into a mailing list by accident.
//
// The domain has to be verified before the provider will deliver to anybody. That is a fact about
// the account, not about this code: when it is not verified the provider answers with an error, and
// the caller reports it as a configuration problem rather than as "the person's mail is broken".
import { SERVICE_SLOTS, serviceKeyChain } from "./service_keys.ts";

export const RESEND_ENDPOINT = "https://api.resend.com/emails";

/**
 * The sending address. A subdomain of our own domain keeps the sending reputation away from the
 * site's own mail, which is what the provider recommends and what the zone we control allows.
 * `SOLINA_MAIL_FROM` overrides it once the verified domain is a different one.
 */
export const DEFAULT_MAIL_FROM = "Solina <solina@send.solina.suly.cloud>";

export type MailFailureCode =
  | "key_missing"
  | "key_refused"
  | "domain_unverified"
  | "rate_limited"
  | "invalid_message"
  | "provider_failed"
  | "provider_unreachable";

export type MailResult =
  | { ok: true; id: string | null }
  | { ok: false; code: MailFailureCode };

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/u;

/** One address, plainly written. Anything else is refused rather than guessed at. */
export function isSingleAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const address = value.trim();
  if (address.length < 5 || address.length > 254) return false;
  if (address.includes(" ") || address.includes(",")) return false;
  return EMAIL.test(address);
}

function failure(code: MailFailureCode): MailResult {
  return { ok: false, code };
}

/**
 * One message, one address.
 *
 * `from` is a configuration value, never a person's input: an agent that could choose the sender
 * could send mail as somebody else on the domain.
 */
export async function sendMail(input: {
  client: unknown;
  userId: string;
  to: string;
  subject: string;
  text?: string;
  html?: string;
  from?: string;
  replyTo?: string;
  fetchImpl?: FetchLike;
  env?: { get: (key: string) => string | undefined };
}): Promise<MailResult> {
  const env = input.env ?? Deno.env;
  const to = typeof input.to === "string" ? input.to.trim() : "";
  const subject = typeof input.subject === "string" ? input.subject.trim() : "";
  const text = typeof input.text === "string" ? input.text : "";
  const html = typeof input.html === "string" ? input.html : "";
  if (!isSingleAddress(to) || subject.length === 0 || subject.length > 200) return failure("invalid_message");
  if (!text.trim() && !html.trim()) return failure("invalid_message");
  if (input.replyTo && !isSingleAddress(input.replyTo)) return failure("invalid_message");

  let key: string | null = null;
  try {
    const chain = await serviceKeyChain(input.client, input.userId, SERVICE_SLOTS.mail, { env });
    key = (await chain.next())?.key ?? null;
  } catch {
    key = null;
  }
  if (!key) return failure("key_missing");

  const body: Record<string, unknown> = {
    from: input.from ?? env.get("SOLINA_MAIL_FROM") ?? DEFAULT_MAIL_FROM,
    to: [to],
    subject,
  };
  if (text.trim()) body.text = text;
  if (html.trim()) body.html = html;
  if (input.replyTo) body.reply_to = input.replyTo;

  const fetchImpl: FetchLike = input.fetchImpl ?? ((request, init) => fetch(request, init));
  let response: Response;
  try {
    response = await fetchImpl(RESEND_ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return failure("provider_unreachable");
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    // The provider refuses to deliver from an unverified domain; that is the account's state, and
    // it is the one failure a person can actually fix, so it is read before the status is. A
    // restricted sending key answers the same way, and it is the same fix.
    if (/domain/i.test(detail) && /(verif|not allowed|restricted)/i.test(detail)) return failure("domain_unverified");
    if (response.status === 401 || response.status === 403) return failure("key_refused");
    if (response.status === 429) return failure("rate_limited");
    if (response.status === 422) return failure("invalid_message");
    return failure("provider_failed");
  }

  const payload = await response.json().catch(() => null) as { id?: string } | null;
  return { ok: true, id: typeof payload?.id === "string" ? payload.id : null };
}

/** One sentence per failure, in Arabic, for the person. No provider name, no status code. */
export const MAIL_FAILURE_TEXT: Record<MailFailureCode, string> = {
  key_missing: "الإيميل مش متظبّط على الحساب ده لسه، فمقدرتش أبعت. ضيف مفتاح خدمة الإيميل من صفحة المفاتيح.",
  key_refused: "خدمة الإيميل رفضت المفتاح. حدّثه من صفحة المفاتيح وأنا أعيد الإرسال.",
  domain_unverified: "الدومين اللي هبعت منه لسه مش متأكد عليه عند خدمة الإيميل، فمفيش رسايل بتتبعت لحد. دي حاجة في إعدادات الحساب.",
  rate_limited: "خدمة الإيميل مشغولة شوية دلوقتي. استنى دقيقة وجرّب تاني.",
  invalid_message: "الرسالة ناقصة: محتاج عنوان بريد صحيح، وموضوع، ونص.",
  provider_failed: "حصلت مشكلة عند خدمة الإيميل وما اتبعتش الرسالة. جرّب تاني بعد شوية.",
  provider_unreachable: "مقدرتش أوصل لخدمة الإيميل دلوقتي. جرّب تاني بعد شوية.",
};

/** The sentence for one failure. */
export function mailFailureText(result: MailResult): string | null {
  return result.ok ? null : MAIL_FAILURE_TEXT[result.code] ?? MAIL_FAILURE_TEXT.provider_failed;
}

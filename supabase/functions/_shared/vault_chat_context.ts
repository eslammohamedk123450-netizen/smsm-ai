// The vault, for the plain-chat path.
//
// Chat mode has no tools: the request goes to the model with a short prompt and nothing else. That
// is why a person asking about his own vault in chat was told the feature does not exist, while the
// screen sits two taps away in Settings. Two things fix that without turning chat into an agent:
//
// 1. a question about the vault is answered from the vault's own metadata, here on the server, so
//    the answer is a fact rather than a guess, and it costs no model call;
// 2. every chat turn carries a short line saying the vault exists, what it is for, and that a
//    secret is never typed into the chat.
//
// Nothing in this module can read a value: `listUserVaultEntries` and `listUserVaultGrants` return
// metadata only, and both answers below are built from labels, actions and counts.
import {
  issueVaultCaptureLink,
  resolveVaultWebBase,
  listUserVaultEntries,
  listUserVaultGrants,
  VAULT_LINK_TTL,
  VAULT_MAX_USES,
  type VaultClient,
  type VaultEntry,
  type VaultGrant,
} from "./user_vault.ts";

export type VaultChatQuestion = "list" | "open" | "need_secret" | null;

/** Where a link handed to a person in chat has to point. Same origin the skills fall back to. */
export function vaultChatWebBase(): string {
  try {
    return resolveVaultWebBase();
  } catch {
    return "https://solina.suly.cloud";
  }
}

const VAULT_WORD = /(?:خزنت|خزنة|الخزنة|vault)/iu;
const OPEN_INTENT = /(?:افتح|فتح|فين|مكان|وصلني|open|where)/iu;
const LIST_INTENT = /(?:ايه|إيه|ايش|محتوى|فيه|فيها|عندي|فيها|what|list|show|اعرض|قولي)/iu;
const SECRET_WORD = /(?:مفتاح|توكن|باسبورد|باسورد|كلمة\s*السر|(?:^|\s)(?:سر|أسرار|اسرار)(?:\s|$)|api[\s_-]?key|token|secret|credential)/iu;
const USE_INTENT = /(?:استخدم|استعمل|محتاج|محتاجة|عايز|عاوز|ضيف|حط|سجل|use|add|need)/iu;
// "I want to add a key" is the ask this answers. "Use my key" and "which key should I get" are not.
const ADD_INTENT = /(?:أضيف|اضيف|ضيف|أضف|اضف|احفظ|أحفظ|سجل|سجّل|حط|خزن|اربط|اربطلي|add|save|store|provide|give\s+you)/iu;
const LINK_ASK = /(?:رابط|لينك|link|url)/iu;

/** What the message is asking about the vault, if anything. */
export function classifyVaultChatQuestion(text: string): VaultChatQuestion {
  const value = String(text ?? "").normalize("NFKC").trim();
  if (!value) return null;
  if (VAULT_WORD.test(value)) {
    // "افتح لي خزنة الأسرار" wants the door, "إيه اللي في خزنتي" wants the contents.
    if (OPEN_INTENT.test(value) && !LIST_INTENT.test(value)) return "open";
    return "list";
  }
  if (SECRET_WORD.test(value) && USE_INTENT.test(value)) return "need_secret";
  return null;
}

const EMPTY_ANSWER = [
  "خزنتك فاضية دلوقتي.",
  "لو عندك مفتاح أو توكن عايز الوكيل يستخدمه، أقدر أعملك رابط تضيفه فيه من غير ما تكتبه في المحادثة: فعّل «وكيل» وابعت الطلب، والرابط بيتبعت لك لوحده.",
  "السر بعد ما يتحفظ ما بيتقراش، لا لك ولا لي: بيتستخدم في المكان اللي اتسمح له بيه بس.",
].join(" ");

const WHERE_ANSWER = [
  "الخزنة موجودة في الإعدادات: الإعدادات ← خزنة الأسرار.",
  "هتلاقي فيها الأسرار اللي ضفتها، وكل سر مسموح يستخدمه في إيه، وكم مرة استُخدم، والأذونات اللي منحتها، وتقدر تلغي أي إذن أو تحذف أي سر من هناك.",
  "ولو حبيت تضيف سر جديد، أقدر أعملك رابط تضيفه فيه من غير ما تكتبه في المحادثة.",
].join(" ");

function when(iso: string | null): string {
  if (!iso) return "لسه ما اتستخدمش";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "لسه ما اتستخدمش";
  return new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Cairo" }).format(date);
}

/** The answer to "what is in my vault", built from metadata only. */
export function vaultChatAnswer(entries: VaultEntry[], grants: VaultGrant[]): string {
  if (entries.length === 0) return EMPTY_ANSWER;
  const lines: string[] = [`خزنتك فيها ${entries.length} سر:`];
  for (const entry of entries) {
    const actions = entry.allowedActions.length ? entry.allowedActions.join("، ") : "لسه محدّدش";
    lines.push(`- «${entry.label}»: مسموح في ${actions}، استُخدم ${entry.usesCount} من ${entry.maxUses}. آخر استخدام: ${when(entry.lastUsedAt)}.`);
  }
  const live = grants.filter((grant) => grant.status === "active");
  if (live.length > 0) {
    lines.push(`أذونات سارية: ${live.map((grant) => `«${grant.label}» في ${grant.actionKey} (${grant.scope === "once" ? "مرة واحدة" : "دائمًا"})`).join("، ")}.`);
  }
  lines.push("القيم نفسها مش بتتعرض هنا ولا في المحادثة: السر بيتستخدم في مكانه بس. تقدر تلغي أي إذن أو تحذف أي سر من الإعدادات ← خزنة الأسرار.");
  return lines.join("\n");
}

/** The services a plain-chat ask can name, with the slot and the one action the link will allow. */
const SERVICES: Array<{ match: RegExp; slotKey: string; label: string; action: string }> = [
  { match: /openai|chatgpt/iu, slotKey: "openai_api_key", label: "مفتاح OpenAI", action: "openai.chat" },
  { match: /anthropic|claude/iu, slotKey: "anthropic_api_key", label: "مفتاح Anthropic", action: "anthropic.chat" },
  { match: /github/iu, slotKey: "github_token", label: "توكن GitHub", action: "github.api" },
  { match: /google|gemini/iu, slotKey: "google_api_key", label: "مفتاح Google", action: "google.api" },
  { match: /supabase/iu, slotKey: "supabase_service_key", label: "مفتاح Supabase", action: "supabase.api" },
  { match: /stripe/iu, slotKey: "stripe_secret_key", label: "مفتاح Stripe", action: "stripe.api" },
  { match: /telegram|تليجرام|تلجرام/iu, slotKey: "telegram_bot_token", label: "توكن بوت تيليجرام", action: "telegram.bot" },
];

export type VaultChatPlan =
  | { kind: "answer"; text: string }
  | { kind: "mint"; slotKey: string; label: string; action: string }
  | { kind: "ask_service" }
  | null;

/**
 * What a plain-chat message asks for. The only case that mints is a message that asks to add, save
 * or provide a secret and names the service it belongs to; anything vaguer gets one question back
 * rather than a link scoped by a guess.
 */
export function planVaultChatQuestion(text: string): VaultChatPlan {
  const value = String(text ?? "").normalize("NFKC").trim();
  if (!value) return null;
  // An ask to add a secret wins over the word "خزنة" in the same sentence: "ضيف مفتاح OpenAI لخزنتي"
  // is a request for a link, not a request to read the vault.
  if (SECRET_WORD.test(value) && (ADD_INTENT.test(value) || LINK_ASK.test(value))) {
    const service = SERVICES.find((entry) => entry.match.test(value));
    if (!service) return { kind: "ask_service" };
    return { kind: "mint", slotKey: service.slotKey, label: service.label, action: service.action };
  }
  if (VAULT_WORD.test(value)) {
    if (OPEN_INTENT.test(value) && !LIST_INTENT.test(value)) return { kind: "answer", text: WHERE_ANSWER };
    return { kind: "answer", text: "" }; // filled from the vault's metadata by the caller
  }
  return null;
}

const ASK_SERVICE_ANSWER = [
  "أقدر أعملك رابط تضيف فيه السر من غير ما تكتبه هنا، ومحتاج أعرف حاجتين بس:",
  "السر لمين (OpenAI، Anthropic، GitHub، Google، Supabase، Stripe، أو تيليجرام)، وهتستخدمه في إيه.",
  "قولي الخدمة وأنا أبعتلك الرابط على طول، وما تكتبش القيمة في المحادثة.",
].join(" ");

/** The reply that carries a link, with everything the page will show and the rule about typing. */
export function vaultLinkChatReply(input: { url: string; label: string; action: string; maxUses: number; ttlMinutes: number }): string {
  return [
    `رابط إضافة «${input.label}» جاهز: ${input.url}`,
    `الرابط صالح لمرة واحدة، ولمدة ${input.ttlMinutes} دقيقة، وبيبطل بعد الحفظ أو بعد أول استخدام.`,
    `مسموح باستخدام السر في: ${input.action}، وبحد أقصى ${input.maxUses} استخدام.`,
    "اكتب القيمة في الصفحة نفسها، مش هنا: بعد الحفظ ما بتتقراش، لا لك ولا لي.",
  ].join("\n");
}

const NOT_PROVISIONED_ANSWER = [
  "الخزنة موجودة في الإعدادات ← خزنة الأسرار، لكنها لسه مش مفعّلة على السيرفر، فما عملتش رابط.",
  "لما تتفعّل، هتقدر تضيف مفاتيحك من رابط آمن من غير ما تكتبها في المحادثة.",
].join(" ");

/**
 * The line every plain-chat turn carries, so the model never denies a feature that exists.
 *
 * One line, measured: the three-line version was 342 characters on every chat turn including a
 * greeting. The two facts a turn needs are that the vault exists and that a secret is never typed
 * into the chat; how the link works is answered by the link itself when one is minted.
 */
export function vaultChatInstruction(): string {
  return "خزنة الأسرار: للمستخدم خزنة في الإعدادات ← خزنة الأسرار، بتخزن مفاتيح وتوكنات وتستخدمها من غير ما تتقرا. لو سأل عنها ما تقولش إنها مش موجودة، ولو طلب تستخدمي سر، ما تطلبش منه يكتبه في المحادثة: القيمة بتتكتب في رابط إضافة.";
}

/**
 * Answers a vault question in plain chat, or returns null when the message is not about the vault.
 * The one write it can make is a capture link for the person's own account, and only when the
 * message asks for one and names the service: one call, one link, never a retry.
 */
/**
 * The vault, as a reply, is now one thing: the capture link.
 *
 * `answerVaultChatQuestion` served the listing, the where-is-it paragraph and the ask-which-service
 * question from metadata, and every one of those is a fact she can say herself. It is gone. The link
 * stays in `vaultLinkReplyIfAsked` because a link must carry its exact URL, and the facts stay in
 * `vaultFactsFor` for her to answer from.
 */

/**
 * The reply that must be exact: the capture link, and only that.
 *
 * Same body as the mint branch of `answerVaultChatQuestion`, exposed on its own so the router can stop
 * serving the listing answer without losing the one reply that carries a URL. Returns null for every
 * other vault question: those become facts for her (`vaultFactsFor`), not sentences from us.
 */
export async function vaultLinkReplyIfAsked(input: {
  client: VaultClient;
  userId: string;
  text: string;
  webBaseUrl?: string;
  onMint?: (mint: { slotKey: string; label: string; action: string }) => void | Promise<void>;
}): Promise<string | null> {
  const plan = planVaultChatQuestion(input.text);
  if (!plan || plan.kind !== "mint") return null;
  try {
    const link = await issueVaultCaptureLink(input.client, {
      userId: input.userId,
      slotKey: plan.slotKey,
      label: plan.label,
      allowedActions: [plan.action],
      description: null,
      webBaseUrl: input.webBaseUrl ?? vaultChatWebBase(),
    });
    try {
      await input.onMint?.({ slotKey: plan.slotKey, label: link.label, action: plan.action });
    } catch (err) {
      console.error("Could not record the vault link:", err instanceof Error ? err.message : String(err));
    }
    return vaultLinkChatReply({
      url: link.url,
      label: link.label,
      action: plan.action,
      maxUses: VAULT_MAX_USES.default,
      ttlMinutes: VAULT_LINK_TTL.default,
    });
  } catch {
    return NOT_PROVISIONED_ANSWER;
  }
}

/**
 * What the vault holds, as facts for her to answer from.
 *
 * The listing answer and the where-is-it answer were served instead of her until 15 Dec. The facts do
 * not change; what changes is who writes the sentence. Null when the message is not about the vault,
 * and null when the vault cannot be read, so the turn keeps its own honest answer instead of a claim.
 */
export async function vaultFactsFor(client: VaultClient, userId: string, text: string): Promise<string | null> {
  const plan = planVaultChatQuestion(text);
  if (!plan) return null;
  if (plan.kind === "mint") return null;
  if (plan.kind === "ask_service") return "الأسرار المتاحة للإضافة: OpenAI، Anthropic، GitHub، Google، Supabase، Stripe، أو تيليجرام.";
  if (plan.text) return plan.text;
  try {
    const entries = await listUserVaultEntries(client, userId);
    const grants = await listUserVaultGrants(client, userId);
    return vaultChatAnswer(entries, grants);
  } catch {
    return null;
  }
}

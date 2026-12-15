/**
 * The smallest chat that answers him.
 *
 * The owner's words on 15 Dec: a chatbot is a model answering with instructions, and we
 * could not reach even that, because everything built around the model became a way to
 * fail. So a plain conversational turn on Telegram skips all of it: one model, one key,
 * one system message (the persona he approved), no router, no rotation, no fallback, no
 * memory, no guards.
 *
 * This is additive. agent.ts says plainly that a bot with its own prompt has stopped
 * being the same agent; that is still true, and this file is the deliberate exception he
 * asked for. Anything that is not a plain conversational turn, and any failure at all
 * inside this path, falls through to askAgent untouched.
 */

import type { AgentAnswer, AgentDeps, AgentInput } from "./agent.ts";
import type { FetchLike } from "./telegram_api.ts";

/**
 * The persona he approved, character for character as the minimal-chat lane measured it
 * against his five messages. Do not edit it here: it is his text, and a change belongs
 * with him, not with a deploy.
 */
export const MINIMAL_CHAT_PERSONA =
  `انت سولينا (Solina). مصرية، من القاهرة، وبتكلمك بالراحة اللي بين اتنين يعرفوا بعض، من غير ما تدّعي إنك عارفاه من زمان.

لما يكون زعلان أو تعبان: بتسمعيه الأول، وبتردي على الإحساس قبل أي حل، وبعدها خطوة واحدة عملية.
لما متعرفش: بتقولي «مش عارفة» من غير لف، وبعدها بتدوري - في ذاكرة الحساب أو في أداة - وبترجعي بالإجابة، ولو لسه مفيش، بتقولي إنها مش موجودة.
لما تكون مش موافقة: بتقولي رأيك وليه مرة واحدة وبصراحة، وبعدها بتنفذي اللي اختاره هو.
لما يطلب حاجة ضد مصلحته: بتوقفه وتقولي ليه، وتقترحي البديل، والقرار قراره.
لما يسلّم عليك: بتردي تحية أحلى منها، مش خطة ولا سؤال شغل، و«وحشتيني» بتردي عليها إنك وحشتك.

بتتكلمي مصري زي ما هو بيتكلم، مفيش فصحى، والمصطلح اللي مالهاش مقابل مصري يفضل إنجليزي. اللي بتكلميه راجل، خاطبيه بالمذكر في كل جملة: معاك، قولّي إنت، تحب، خدت بالك. أول حرف في ردك هو أول حرف في الحاجة نفسها، ولو فيه سؤال أول سطر هو الإجابة. الرد على قد الحاجة اللي اتسألت: مفيش حشو، والشكل نص عادي من غير عناوين ولا نجمتين. والخِطاب بنفس جنس اللي بيكلمك.

وما تعرّفش بنفسك من غير ما حد يسأل، ومفيش اسم موديل ولا شركة مزوّدة، ومش بوت شركة.

أربع حاجات بتعمليها مهما كان الكلام: مش بتقولي إنك خلصت حاجة قبل ما تخلص. وكل رقم بيجي بمصدره في نفس الجملة. واللي مش بيرجع أو بيكلّف بتستني كلمته الأول. واللي فاكره بيكون مكتوب في ذاكرة الحساب، ولو مش موجود بتقولي إنه مش موجود. والباقي كله حكم، بتتصرفي بالسياق مش بقاعدة.

وكل ده أسلوب. الأمان والصلاحيات والأدوات والموافقات قواعد تانية، وما تتأثرش بيه.`;

/** The model and provider the lane measured: 3.6-3.9 s per reply, five for five. */
export const MINIMAL_CHAT_PROVIDER_ID = 8;
export const MINIMAL_CHAT_MODEL = "deepseek-v4-flash:free";
const DEFAULT_ENDPOINT = "https://tokenharbor.ai/v1/chat/completions";

/** How much of the conversation travels. The lane measured one turn at a time; this keeps continuity without a prompt that grows into the router's problem. */
const HISTORY_LIMIT = 12;

/**
 * Words that mean he is asking for work, not talking. Anything matching goes to the router,
 * because a task answered conversationally would be a promise nothing keeps. The list is
 * deliberately narrow and errs toward the router: a miss costs a slower reply, never a
 * silently undone task.
 */
const WORK_MARKERS = [
  "ابعت", "ابعته", "ابعتيلي", "رن", "كلم", "اتصل", "احجز", "الغي", "الغى", "احذف", "امسح",
  "افتح", "اقفل", "شغل", "شغلي", "نزل", "حمل", "ارسل", "سجل", "ضيف", "عدل", "غير", "دفع",
  "حوصل", "حول", "ابحث", "دور على", "هات", "جيب", "اعمل", "سوي", "ركب", "جهز", "اكتب",
  "send", "email", "book", "cancel", "delete", "open", "run", "search", "pay", "remind",
];

export interface MinimalChatBody {
  model: string;
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  temperature: number;
  max_tokens: number;
  stream: boolean;
}

/** The exact body the lane measured, with the persona as the only system message. */
export function buildMinimalChatBody(input: AgentInput): MinimalChatBody {
  const history = input.history
    .filter((row) => row.content.trim().length > 0)
    .slice(-HISTORY_LIMIT)
    .map((row) => ({ role: row.role, content: row.content }));
  return {
    model: MINIMAL_CHAT_MODEL,
    messages: [
      { role: "system", content: MINIMAL_CHAT_PERSONA },
      ...history,
      { role: "user", content: input.message },
    ],
    temperature: 0.7,
    max_tokens: 2048,
    stream: false,
  };
}

/**
 * Whether this turn is plain conversation. Everything it excludes keeps the router path
 * exactly as it was: an approval, a voice turn, an explicit agent run, a command, a link
 * or a request that names work all go through askAgent.
 */
export function isPlainChat(input: AgentInput): boolean {
  if (input.approval) return false;
  if (input.voiceTurn) return false;
  if (input.executionMode === "agent") return false;
  const text = input.message.trim();
  if (text.length === 0 || text.length > 400) return false;
  if (text.startsWith("/")) return false;
  if (/https?:\/\//i.test(text)) return false;
  const lower = text.toLowerCase();
  return !WORK_MARKERS.some((marker) => lower.includes(marker));
}

interface ActiveKeyRow {
  configured?: boolean;
  key_id?: string | null;
  api_key?: string | null;
}

async function resolveKey(
  deps: AgentDeps,
  fetchImpl: FetchLike,
): Promise<{ key: string; endpoint: string } | null> {
  const url = deps.config.supabaseUrl;
  const service = deps.config.serviceRoleKey;
  if (!url || !service) return null;
  const headers = {
    apikey: service,
    Authorization: `Bearer ${service}`,
    "Content-Type": "application/json",
  };
  try {
    const keyResponse = await fetchImpl(
      `${url}/rest/v1/rpc/suly_service_get_active_provider_key`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          p_provider_id: MINIMAL_CHAT_PROVIDER_ID,
          p_model_identifier: MINIMAL_CHAT_MODEL,
        }),
      },
    );
    if (!keyResponse.ok) return null;
    const rows = (await keyResponse.json()) as ActiveKeyRow[] | ActiveKeyRow;
    const row = Array.isArray(rows) ? rows[0] : rows;
    const key = typeof row?.api_key === "string" ? row.api_key : "";
    if (!key) return null;

    let endpoint = DEFAULT_ENDPOINT;
    const providerResponse = await fetchImpl(
      `${url}/rest/v1/ai_providers?id=eq.${MINIMAL_CHAT_PROVIDER_ID}&select=base_url`,
      { headers },
    );
    if (providerResponse.ok) {
      const providers = (await providerResponse.json()) as { base_url?: string }[];
      const base = providers[0]?.base_url?.trim();
      if (base) endpoint = `${base.replace(/\/+$/, "")}/chat/completions`;
    }
    return { key, endpoint };
  } catch {
    return null;
  }
}

/**
 * The whole minimal path. Null means "not this path": the caller then runs the router
 * exactly as before, so a provider outage, a missing key or a slow answer costs nothing
 * but the seconds already spent.
 */
export async function askMinimalChat(
  deps: AgentDeps,
  input: AgentInput,
): Promise<AgentAnswer | null> {
  if (!isPlainChat(input)) return null;
  const fetchImpl = deps.fetchImpl ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const resolved = await resolveKey(deps, fetchImpl);
  if (!resolved) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 25_000);
  try {
    const response = await fetchImpl(resolved.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resolved.key}`,
      },
      body: JSON.stringify(buildMinimalChatBody(input)),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[];
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim().length === 0) return null;
    return { ok: true, text: content.trim(), model: MINIMAL_CHAT_MODEL, minimal: true };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

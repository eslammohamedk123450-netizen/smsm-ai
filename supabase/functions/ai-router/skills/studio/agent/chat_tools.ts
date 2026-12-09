// Chat tools: one registry, one dispatcher.
//
// A chat skill answers inside the ordinary conversation instead of sending the customer to a tool
// page. Two runners cover every case: 'model' skills are text-in, text-out jobs the model already
// running can do from the skill's own instruction, and 'backend' skills forward to the function that
// already does the work, with the user's own Authorization, so metering and refunds stay there once.
//
// The registry is assembled from one module per family, so several people can write skills at the
// same time without touching the same file. This file owns the merge, the checks, the dispatcher and
// the two rules every skill inherits; a family module owns only its own entries.
//
// Money: nothing here meters a skill of its own. The turn keeps the chat price it has today, exactly
// as a skill's own page does - that page posts tool:<id> to this function and is metered as a chat
// turn, so the skill is reachable in two places at one price. CHAT_TOOL_PRICES is derived from the
// entries, so a price decision is still one field in one place, and every key is checked against the
// platform's action price table before any skill is offered.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type { ToolOutcome } from './tools.ts';
import type { ChatToolSpec } from './chat_tools_spec.ts';
import { CORE } from './chat_tools_core.ts';
import { WRITING } from './chat_tools_writing.ts';
import { DOCUMENTS } from './chat_tools_documents.ts';
import { CV } from './chat_tools_cv.ts';
import { DESIGN } from './chat_tools_design.ts';
import { READING } from './chat_tools_reading.ts';
import { STUDY_VOICE } from './chat_tools_study_voice.ts';
import { RESEARCH } from './chat_tools_research.ts';

/**
 * Merge the family modules. A duplicate id is a load-time error, not a silent overwrite: with eight
 * files feeding one registry, two people defining the same skill is the likely mistake.
 */
function mergeRegistry(parts: Record<string, Record<string, ChatToolSpec>>) {
  const out: Record<string, ChatToolSpec> = {};
  for (const [file, tools] of Object.entries(parts)) {
    for (const [name, spec] of Object.entries(tools)) {
      if (out[name]) throw new Error(`chat_tools: "${name}" is defined twice (again in ${file})`);
      out[name] = spec;
    }
  }
  return out;
}

export const CHAT_TOOLS: Record<string, ChatToolSpec> = mergeRegistry({
  'chat_tools_core.ts': CORE,
  'chat_tools_writing.ts': WRITING,
  'chat_tools_documents.ts': DOCUMENTS,
  'chat_tools_cv.ts': CV,
  'chat_tools_design.ts': DESIGN,
  'chat_tools_reading.ts': READING,
  'chat_tools_study_voice.ts': STUDY_VOICE,
  'chat_tools_research.ts': RESEARCH,
});

/** The price key each chat skill shows on its own page. Not charged here yet: the switch point. */
export const CHAT_TOOL_PRICES: Record<string, string> = Object.fromEntries(
  Object.entries(CHAT_TOOLS).map(([name, spec]) => [name, spec.priceKey])
);

export const chatToolNames = new Set(Object.keys(CHAT_TOOLS));

/**
 * A registry that can silently produce an uncallable skill is worse than the chain it replaced, so
 * every entry is checked the moment this module loads: a runner, a price key, and - per runner - the
 * thing that runner needs to work at all.
 */
function assertRegistry(specs: Record<string, ChatToolSpec>) {
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.runner !== 'model' && spec.runner !== 'backend')
      throw new Error(`chat_tools: "${name}" has no runner`);
    if (!spec.priceKey) throw new Error(`chat_tools: "${name}" has no priceKey`);
    if (!spec.description) throw new Error(`chat_tools: "${name}" has no description`);
    if (spec.runner === 'model' && !spec.instruction)
      throw new Error(`chat_tools: "${name}" is a model skill with no instruction`);
    if (spec.runner === 'backend' && (!spec.path || !spec.body || !spec.textField))
      throw new Error(`chat_tools: "${name}" is a backend skill with no path, body or textField`);
  }
}
assertRegistry(CHAT_TOOLS);

/**
 * Every price key must exist in the platform's own action price table, read once per instance.
 * Returns the keys that are missing; an unreadable table counts as missing, because a skill nobody
 * can charge is exactly the failure this guards.
 */
let priceCheck: { at: number; gaps: Promise<string[]> } | null = null;
const PRICE_CHECK_TTL_MS = 30_000;
export function chatToolPriceGaps(db: SupabaseClient): Promise<string[]> {
  // A result is kept for 30 seconds only, failures included: a price row that comes back must be
  // seen by the next turns, not after this instance is recycled.
  if (!priceCheck || Date.now() - priceCheck.at > PRICE_CHECK_TTL_MS) {
    const gaps = (async () => {
      const { data, error } = await db.from('action_prices').select('action');
      if (error || !Array.isArray(data)) return ['price_table_unreadable'];
      const have = new Set(data.map((row: { action?: string }) => String(row.action ?? '')));
      return Object.values(CHAT_TOOL_PRICES).filter((key) => !have.has(key));
    })().catch(() => ['price_table_unreadable']);
    priceCheck = { at: Date.now(), gaps };
  }
  return priceCheck.gaps;
}

export const chatToolDefs = () =>
  Object.entries(CHAT_TOOLS).map(([name, spec]) => ({
    type: 'function',
    function: {
      name,
      description: spec.description,
      parameters: {
        type: 'object',
        properties: spec.props,
        required: spec.required,
      },
    },
  }));

/**
 * One dispatcher: a registered skill runs by name, with its own runner, its own price key and one
 * failure shape. Adding a skill is one registry entry, not a new branch.
 */
export async function runRegistered(
  name: string,
  args: Record<string, unknown>,
  ctx: { url: string; authHeader: string; clientRef?: string; attachments?: ChatAttachment[] }
): Promise<ToolOutcome> {
  const spec = CHAT_TOOLS[name];
  if (!spec) return { text: 'أداة غير معروفة.' };
  if (spec.runner === 'backend') return runBackend(name, spec, args, ctx);
  return runModel(name, spec, args);
}

/**
 * One rule, applied to every model runner from one place: a skill may never state anything the user
 * did not give. It failed three times in one batch - an invented cafe name, street, opening hours and
 * discount; invented software and standards in a cover letter; two invented proofreading edits - and
 * every one of those is something a customer would send to someone else.
 *
 * The blank is narrow on purpose. The first version of this rule said the placeholder WAS the right
 * answer, and the live chat then answered a three-line sum with "الإجمالي هو (المجموع) جنيه" and a
 * cv_match score with "(النسبة)". A blank belongs only to a personal fact the customer owns and did
 * not state; a computed figure or a tool's own value is an answer and gets written.
 */
const NO_INVENTED_FACTS =
  'قاعدة ملزمة تسبق أي تعليم آخر: لا تذكر أي حقيقة أو اسم أو رقم أو سعر أو عنوان أو تاريخ أو خصم أو نسبة أو اسم أداة أو بيانات اعتماد لم يذكرها المستخدم في النص، ' +
  'ولا تخمّن ولا تكمل من معرفتك. ' +
  'لا تكتب أبداً أي خانة بين قوسين مربعين. املأ كل بيان تواصل أو هوية مما كتبه المستخدم حرفياً، وإن غاب بيان فاحذف سطره كلياً ولا تضع مكانه شيئاً. الرقم الذي تحسبه من أرقام المستخدم يُكتب محسوباً: ' +
  'الرقم الذي تحسبه من أرقام المستخدم يُكتب محسوباً، وأي قيمة أعادتها أداة في هذه المحادثة تُكتب كما هي، ولا خانة مكانها.';

/**
 * The same requirement said as a shape, because "do not" is what the model ignored twice. The shape
 * is a complete text, not a form: a slot exists only for a personal fact the customer owns and did
 * not give, and never for a figure, a percentage, a discount or anything a tool returned. An answer
 * written as a form with holes is not a safer answer, it is an unfinished one.
 */
const SHAPE_RULE =
  'اكتب الإجابة نصاً كاملاً صالحاً للاستخدام كما هو، لا نموذجاً بخانات. ' +
  'ممنوع أي قوسين مربعين في النص: املأ كل بيان تواصل (هاتف، بريد، اسم، عنوان) مما كتبه المستخدم، وإن لم يذكره فاترك ذلك السطر خارج الخطاب كلياً. ' +
  'ولا تضع بين قوسين أبداً رقماً محسوباً من كلامه، ولا نسبة، ولا خصماً، ولا سعراً، ولا قيمة أعادتها أداة، ولا كلمة تحتاجها الجملة لتكون جملة. ' +
  'كل تاريخ تكتبه يكون بتوقيت القاهرة، والتاريخ اليوم مذكور أدناه؛ لا تكتب تاريخاً غيره إلا إن ذكره المستخدم.';

/**
 * Run a text skill: hand the model the rule, the skill's own instruction and the user's text, so the
 * answer is written once, in the conversation, by the model that is already running. No second model
 * call, no metering of its own, no file.
 */
function runModel(name: string, spec: ChatToolSpec, args: Record<string, unknown>): ToolOutcome {
  const body = String(args.text ?? '').trim();
  if (!body) {
    return {
      text: 'لم يصل نص. اطلب من المستخدم النص المطلوب، ولا تخمّنه من الرسالة السابقة.',
      refused: 'no_text',
    };
  }
  const limit = spec.maxInput;
  if (limit && body.length > limit) {
    return {
      text: `النص أطول من أن يُنفَّذ في مرور واحد (${body.length} حرفاً، والحد ${limit}). اطلب من المستخدم تقسيمه إلى أجزاء ثم أعد المحاولة على كل جزء.`,
      refused: 'too_long',
    };
  }
  const extras: string[] = [];
  if (name === 'translate')
    extras.push(`\nاللغة الهدف: ${String(args.to ?? '').trim() || 'العربية'}`);
  if (args.platform) extras.push(`\nالمنصة: ${String(args.platform).trim()}`);
  if (name === 'formal_email' && args.to) extras.push(`\nالمرسل إليه: ${String(args.to).trim()}`);
  if (args.company) extras.push(`\nالشركة: ${String(args.company).trim()}`);
  if (args.entity) extras.push(`\nالجهة: ${String(args.entity).trim()}`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  extras.push(`\nتاريخ اليوم (القاهرة): ${today}`);
  return {
    text: `${NO_INVENTED_FACTS}\n${SHAPE_RULE}\n\n${spec.instruction}${extras.join('')}\n\nالنص:\n${body.slice(0, 8000)}`,
  };
}

/**
 * What a customer reads when a backend skill fails: never a status code. The code goes to the
 * function log, where it is useful to us and cannot alarm anyone.
 */
const FAIL_TEXT: Record<string, string> = {
  too_long: 'النص أطول من المسموح لهذه الأداة. اختصره وأعد المحاولة.',
  no_attachment:
    'مفيش ملف مرفق مع الرسالة. اطلب من المستخدم يرفق الصورة أو الملف مع رسالته ثم أعد المحاولة، ولا تنفّذ الأداة على نص. لم يُخصم أي كريدت.',
  service_unavailable: 'الأداة غير متاحة مؤقتاً. لم يُخصم أي كريدت، حاول بعد قليل.',
  tool_unavailable: 'الأداة غير متاحة مؤقتاً. لم يُخصم أي كريدت، حاول بعد قليل.',
  duplicate_submission:
    'الطلب نفسه قيد التنفيذ بالفعل. اطلب من المستخدم الانتظار قليلاً بدل إعادة الإرسال.',
};

function fail(status: number | undefined, error: unknown): ToolOutcome {
  const code = status ? `HTTP ${status}${error ? ' ' + String(error) : ''}` : 'network';
  console.error('chat tool backend failed', code);
  if (status === 402)
    return { text: 'رصيد المستخدم لا يكفي لهذه الأداة.', refused: 'insufficient_balance' };
  if (status === 401) return { text: 'انتهت جلسة المستخدم. اطلب منه تسجيل الدخول ثم أعد المحاولة.' };
  const known = typeof error === 'string' ? FAIL_TEXT[error] : undefined;
  return {
    text: `${known ?? 'تعذّر تنفيذ الأداة الآن.'} اعتذر للمستخدم واطلب منه المحاولة بعد قليل.`,
  };
}

/**
 * Forward a skill to the function that already does the work, with the user's own Authorization.
 * Metering, limits and refunds stay in that function, once - the same arrangement the front-door
 * bridges use. The turn's own reference is already on the chat run, so the forward carries a
 * suffixed one: the skill keeps its never-charge-twice check without colliding with the turn.
 */
export interface RawBackendResult {
  ok: boolean;
  status?: number;
  data: any;
}

/** A file the customer attached to this message. It lives in memory for the turn only. */
export interface ChatAttachment {
  name: string;
  type: string;
  size: number;
  bytes: Uint8Array;
}

/**
 * The attachments channel, switched per account. Off unless the environment says otherwise, so a
 * deploy without the switch behaves exactly as before: the tools that need a file are not offered,
 * and a turn that somehow carries one is served as a plain text turn.
 */
export function turnFilesEnabled(uid: string): boolean {
  const mode = String(Deno.env.get('CHAT_FILES_MODE') ?? 'off')
    .trim()
    .toLowerCase();
  if (mode === 'all') return true;
  if (mode !== 'users') return false;
  return String(Deno.env.get('CHAT_FILES_USERS') ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .includes(String(uid).toLowerCase());
}

/** The spec behind a skill name, for a caller that has to look before it runs (the job hand-off). */
export const chatToolSpec = (name: string): ChatToolSpec | undefined => CHAT_TOOLS[name];

/**
 * The same forward, but the whole response comes back instead of only its text field. A job needs
 * everything: the files the skill made, the cost it charged, the balance it left behind.
 */
export async function runBackendRaw(
  name: string,
  spec: ChatToolSpec,
  args: Record<string, unknown>,
  ctx: {
    url: string;
    authHeader: string;
    clientRef?: string;
    attachments?: ChatAttachment[];
    userText?: string;
  }
): Promise<RawBackendResult> {
  const ref =
    ctx.clientRef && ctx.clientRef.length + name.length + 1 <= 64
      ? `${ctx.clientRef}-${name}`
      : undefined;
  if (spec.input === 'attachment') {
    // The file came with the turn and is forwarded as it arrived: multipart, the customer's own
    // Authorization, and the same suffixed reference every other backend skill carries, so the
    // function's never-charge-twice check works here too. No file, no call, no charge.
    const file = (ctx.attachments ?? [])[0];
    if (!file) return { ok: false, status: 400, data: { error: 'no_attachment' } };
    const form = new FormData();
    // Copied into its own ArrayBuffer-backed array so the Blob part type-checks.
    const part = new Uint8Array(file.bytes.length);
    part.set(file.bytes);
    form.append('file', new Blob([part], { type: file.type }), file.name);
    if (ref) form.append('client_ref', ref);
    const sent = await fetch(`${ctx.url}/functions/v1/${spec.path}`, {
      method: 'POST',
      headers: {
        Authorization: ctx.authHeader,
        apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      },
      body: form,
    }).catch(() => null);
    const out = sent ? await sent.json().catch(() => ({})) : {};
    return { ok: !!sent?.ok, status: sent?.status, data: out };
  }
  const res = await fetch(`${ctx.url}/functions/v1/${spec.path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ctx.authHeader,
      // The skill's page sends the publishable key beside the bearer token; send the same pair.
      apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
    },
    body: JSON.stringify(spec.body ? spec.body(args, ref, { userText: ctx.userText }) : {}),
  }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  return { ok: !!res?.ok, status: res?.status, data };
}

async function runBackend(
  name: string,
  spec: ChatToolSpec,
  args: Record<string, unknown>,
  ctx: { url: string; authHeader: string; clientRef?: string; attachments?: ChatAttachment[] }
): Promise<ToolOutcome> {
  const r = await runBackendRaw(name, spec, args, ctx);
  const text = spec.textField ? r.data?.[spec.textField] : undefined;
  if (r.ok && typeof text === 'string' && text.trim()) {
    // A skill that made a file returns it beside its text (creative-docs answers
    // { reply, files: [{ name, url }] }). The turn already knows what to do with one - index.ts
    // pushes out.file into files and the chat renders each entry as a download link - so the only
    // thing missing was this hand-off. The URL is passed exactly as the function returned it, a
    // signed storage link, and never rebuilt here. One file only: ToolOutcome carries one, and the
    // first entry is the document the customer asked for (a PDF copy can come second).
    const first = Array.isArray(r.data?.files) ? r.data.files[0] : null;
    const file =
      first && typeof first.name === 'string' && typeof first.url === 'string' && first.url
        ? { name: first.name, url: first.url }
        : undefined;
    return {
      text,
      file,
      newBalance: typeof r.data?.new_balance === 'number' ? r.data.new_balance : undefined,
      cost: typeof r.data?.cost === 'number' ? r.data.cost : undefined,
    };
  }
  return fail(r.status, r.data?.error);
}

// Kept for the old per-tool branch, which stays in place and unreachable until the registry has
// proven itself in the chat. New code goes through runRegistered.
export const runChatTool = (name: string, args: Record<string, unknown>): ToolOutcome => {
  const spec = CHAT_TOOLS[name];
  if (!spec || spec.runner !== 'model') return { text: 'أداة غير معروفة.' };
  return runModel(name, spec, args);
};

export const runLinkSummary = (
  args: Record<string, unknown>,
  ctx: { url: string; authHeader: string; clientRef?: string }
): Promise<ToolOutcome> => runBackend('link_summary', CHAT_TOOLS.link_summary, args, ctx);

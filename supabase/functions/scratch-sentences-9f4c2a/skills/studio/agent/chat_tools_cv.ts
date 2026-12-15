// CV family for the chat tool registry. All three forward to the creative-docs function, which
// meters itself (agent_run_begin with p_action = the tool name, refund on failure) and answers
// { reply, files, cost, new_balance }. The dispatcher reads one text field, so the answer is `reply`.
// Caveat: the dispatcher drops `files`, so cv_write and cv_tailor save the file to the customer's
// library (the reply says so) but the chat shows no download link.
import { obj, str, type ChatToolSpec } from './chat_tools_spec.ts';

const asMessages = (content: string) => [{ role: 'user', content }];
/** A CV and a job ad pasted in one message, split without asking the model to do it.
 *  The model used to be handed two required arguments, so on a single pasted message it could not
 *  fill either and answered from its own head instead of calling the tool at all (eval T12, and the
 *  baseline before it). Now the arguments are optional and the split happens here on the customer's
 *  own words: a rule line if there is one, else the last "السيرة" marker before the last "الإعلان"
 *  marker. When nothing splits, the whole message goes in as the CV and the function asks its own
 *  question at cost 0, which is the behaviour we already had. */
const MARK_HEAD = /[\s،.:؛!؟()\-]/;
const CV_MARK = /(?:السيره الذاتيه|السيره|سيرتي|cv|resume)/gi;
const AD_MARK =
  /(?:بالاعلان|الاعلان|اعلان الوظيفه|اعلان وظيفه|الوظيفه المطلوبه|الوظيفه|مطلوب|المطلوب|job ad|job description|requirements)/gi;
/** Same length as the input: only one-letter substitutions, so an index found here is valid there. */
const foldLetters = (s: string) => s.replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
function lastMark(re: RegExp, s: string): number {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  let at = -1;
  while ((m = re.exec(s))) {
    if (m.index === 0 || MARK_HEAD.test(s[m.index - 1])) at = m.index;
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  return at;
}
function cvPair(args: Record<string, unknown>, userText?: string): { cv: string; ad: string } {
  const cv = String(args.cv ?? '').trim();
  const ad = String(args.job_ad ?? '').trim();
  if (cv && ad) return { cv, ad };
  const text = String(userText ?? '').trim();
  if (text) {
    const parts = text.split(/\n\s*(?:-{3,}|={3,})\s*\n/);
    if (parts.length >= 2) return { cv: parts[0].trim(), ad: parts.slice(1).join('\n').trim() };
    const folded = foldLetters(text);
    const cvAt = lastMark(CV_MARK, folded);
    const adAt = lastMark(AD_MARK, folded);
    if (cvAt >= 0 && adAt > cvAt + 10) {
      return { cv: text.slice(cvAt, adAt).trim(), ad: text.slice(adAt).trim() };
    }
  }
  return { cv: cv || text, ad };
}

const withFormat = (text: unknown, format: unknown) =>
  `${String(text ?? '').trim()}${/pdf/i.test(String(format ?? '')) ? '\nPDF' : ''}`;

const ALL_CV: Record<string, ChatToolSpec> = {
  cv_write: {
    runner: 'backend',
    description:
      'سيرة ذاتية جديدة من بيانات المستخدم (الاسم، الوظيفة، الخبرات، التعليم، المهارات، التواصل) ملف Word أو PDF في مكتبته. لمن لا سيرة عنده. لا تُنشئ أي معلومة غير مذكورة.',
    props: {
      details: str(
        'كل ما ذكره المستخدم عن نفسه كما كتبه: الاسم الكامل، الوظيفة المستهدفة، الخبرات (الجهة والمدة والإنجازات)، التعليم، المهارات، وسيلة التواصل. لا تُكمل ما لم يذكره.'
      ),
      format: str('"pdf" فقط إن طلب المستخدم PDF صراحة، وإلا اتركه فارغاً (Word).'),
    },
    required: ['details'],
    priceKey: 'cv_write',
    path: 'creative-docs',
    body: (args) => ({ tool: 'cv_write', messages: asMessages(withFormat(args.details, args.format)) }),
    textField: 'reply',
  },
  cv_match: {
    runner: 'backend',
    description:
      'قارن سيرة ذاتية موجودة بإعلان وظيفة وأعطِ عدد المتطلبات التي تطابقها سيرتك من إجمالي متطلبات الإعلان، وما هو متوفر وما ينقص، وصياغات أقوى ونصائح، كنص في المحادثة بلا ملف. تحتاج نص السيرة ونص الإعلان معاً. إن أراد المستخدم سيرة معدلة كملف فاستخدم cv_tailor.',
    props: {
      cv: str('نص السيرة الذاتية إن كان في رسالة منفصلة. اتركه فارغاً إذا لصق المستخدم السيرة والإعلان معاً: النظام يفصلهما من رسالته.'),
      job_ad: str('نص إعلان الوظيفة إن كان في رسالة منفصلة. اتركه فارغاً إذا كانا معاً في رسالة واحدة.'),
    },
    // Both optional on purpose: a customer who pastes the CV and the ad in one message is the common
    // case, and two required arguments made the model skip the tool and answer from its own head.
    required: [],
    priceKey: 'cv_match',
    path: 'creative-docs',
    body: (args, _ref, ctx) => {
      const pair = cvPair(args, ctx?.userText);
      return { tool: 'cv_match', messages: asMessages(`${pair.cv}\n---\n${pair.ad}`) };
    },
    textField: 'reply',
  },
  cv_tailor: {
    runner: 'backend',
    description:
      'يرتّب سيرة المستخدم الموجودة لإعلان وظيفة، من كلماته فقط، ملف Word أو PDF مع قائمة بما ينقص. لا يضيف شيئاً من الإعلان. لا وعد بدرجة تطابق ولا ATS. يحتاج نص السيرة والإعلان. للتقييم بلا ملف: cv_match.',
    props: {
      cv: str('نص السيرة الذاتية الحالية إن كان في رسالة منفصلة. اتركه فارغاً إذا لصق المستخدم السيرة والإعلان معاً.'),
      job_ad: str('نص إعلان الوظيفة إن كان في رسالة منفصلة. اتركه فارغاً إذا كانا معاً في رسالة واحدة.'),
      format: str('"pdf" فقط إن طلب المستخدم PDF صراحة، وإلا اتركه فارغاً (Word).'),
    },
    required: [],
    priceKey: 'cv_tailor',
    path: 'creative-docs',
    body: (args, _ref, ctx) => {
      const pair = cvPair(args, ctx?.userText);
      return { tool: 'cv_tailor', messages: asMessages(withFormat(`${pair.cv}\n---\n${pair.ad}`, args.format)) };
    },
    textField: 'reply',
  },
};

// All three ship. cv_write and cv_tailor were held while the dispatcher dropped `files`, because
// their reply promises a Word/PDF and the chat showed no link; runBackend now carries the first file
// back and the chat renders it as a download. Checked against the live client (services/wire-chat.js):
// out.files -> addFiles -> one anchor per entry, and an entry whose url is not https is dropped
// silently, which is why the URL is passed through untouched.
export const CV: Record<string, ChatToolSpec> = {
  cv_write: ALL_CV.cv_write,
  cv_match: ALL_CV.cv_match,
  cv_tailor: ALL_CV.cv_tailor,
};
void obj;


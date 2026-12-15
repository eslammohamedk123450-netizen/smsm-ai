// Reading and extraction.
// - invoice_extract (8 credits) and ocr_ar (2 credits) need the original bytes of a file the customer
//   drops into the chat. Both ship here with input: 'attachment': the turn carries the bytes as
//   multipart and the dispatcher forwards them, so nothing is stored first and no path from a client
//   is trusted. Neither charges anything when no file came with the message - it refuses in words.
// - pdf_chat is still out: it is three metered operations, not one key (ask 1, upload 4, study 2),
//   and its docIds path reaches study_material only. One priceKey cannot price three operations.
import { type ChatToolSpec } from './chat_tools_spec.ts';

export const READING: Record<string, ChatToolSpec> = {
  invoice_extract: {
    runner: 'backend',
    input: 'attachment',
    description:
      'استخرج بيانات فاتورة أو إيصال من صورة أو ملف PDF أرفقه المستخدم مع رسالته: البائع، التاريخ، الإجمالي، الضريبة، والعناصر، مرتبة بالعربية. تحتاج ملفاً مرفقاً مع الرسالة نفسها؛ إن لم يكن هناك ملف فاطلب منه إرفاقه ولا تحاول استخراج شيء من نص. تكلفتها 8 كريدت من محفظته، فاذكر السعر قبل تنفيذها.',
    props: {},
    required: [],
    priceKey: 'invoice_extract',
    path: 'invoice-extract',
    body: () => ({}),
    textField: 'text',
  },
  ocr_ar: {
    runner: 'backend',
    input: 'attachment',
    description:
      'حوّل صورة ورقة مطبوعة أو خط يد أو سكرين شوت أرفقها المستخدم مع رسالته إلى نص عربي قابل للتعديل، ويُسلَّم ملف Word محفوظاً في مكتبته مع رابط تنزيل في المحادثة. تحتاج صورة مرفقة مع الرسالة نفسها؛ إن لم تكن هناك صورة فاطلبها. تكلفتها 2 كريدت، فاذكر السعر قبل تنفيذها.',
    props: {},
    required: [],
    priceKey: 'ocr_ar',
    path: 'ocr',
    body: () => ({}),
    textField: 'reply',
  },
};

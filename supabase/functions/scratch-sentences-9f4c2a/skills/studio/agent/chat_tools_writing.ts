// Writing skills that are text-in, text-out and have no backend of their own: the model already
// running writes them, so they carry the turn's price and nothing else.
import { str, type ChatToolSpec } from './chat_tools_spec.ts';

export const WRITING: Record<string, ChatToolSpec> = {
  application: {
    runner: 'model',
    description:
      'يكتب طلباً رسمياً (وظيفة، قبول، منحة، إجازة، أو ما يشبهها) بصيغة رسمية كاملة. استخدمها عندما يطلب المستخدم تقديم طلب مكتوب لجهة. أجب في المحادثة مباشرة.',
    props: {
      text: str('نوع الطلب والجهة والتفاصيل كما ذكرها المستخدم'),
      entity: str('الجهة إن ذكرها المستخدم'),
    },
    required: ['text'],
    priceKey: 'application',
    instruction:
      'اكتب الطلب المذكور بصيغة رسمية محترمة: سطر المرسل إليه، الموضوع، التحية، متن واضح يشرح الطلب، طلب ختامي مهذب، وكتلة توقيع بعناصر نائبة للاسم ورقم الهاتف والتاريخ. أعد الطلب وحده دون شرح.',
    maxInput: 4000,
  },
  content_ideas: {
    runner: 'model',
    description:
      'يقترح أفكار محتوى لمجال يذكره المستخدم، لكل فكرة زاوية وجمهور. استخدمها عندما يطلب المستخدم أفكاراً لما ينشره. أجب في المحادثة مباشرة.',
    props: { text: str('المجال أو المنتج الذي يريد أفكاراً له') },
    required: ['text'],
    priceKey: 'content_ideas',
    instruction:
      'اقترح عشر أفكار محتوى محددة للمجال المذكور، كل فكرة في سطر: العنوان أو الفكرة، ثم الزاوية في نصف سطر، ثم الجمهور الذي تناسبها. أعد القائمة وحدها دون شرح، ولا تخترع أرقاماً أو نتائج.',
    maxInput: 4000,
  },
};

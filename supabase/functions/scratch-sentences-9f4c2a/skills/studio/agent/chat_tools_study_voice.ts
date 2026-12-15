// Chat tools, study and voice family. Written against the `voice` edge function, which accepts a
// pasted transcript in place of a recording for notes, summarize and meeting, and a typed turn for
// interview. Nothing here can take audio: a chat message is text. Where a page needs a recording,
// the entry says so and asks for the transcript.
//
// NOT in this family, on purpose:
//  - study_buddy: the chat already has `study_material` (bridge.ts) for summary / flashcards / quiz /
//    explain / solve. It quotes the real price per mode and waits for a yes before charging: the gate
//    is in runStudyTool, next to build_website's, and it refuses to run without confirmed=true and a
//    quoted price in the history. A
//    registry entry would charge study_explain, study_summary, study_quiz or study_plan behind one
//    priceKey with no quote, so it would either misprice or skip consent. Study plans are the one
//    mode study_material does not carry; that is a gap, not something to force in here.
import { obj, str, type ChatToolSpec } from './chat_tools_spec.ts';

const NEEDS_TEXT =
  ' لا تستطيع هذه الأداة سماع تسجيل صوتي من رسالة مكتوبة: إن لم يلصق المستخدم النص المفرغ في رسالته فاطلب منه لصقه، أو أن يرفع التسجيل من صفحة الأداة، ولا تستدعها بنص من عندك.';

const ALL_STUDY_VOICE: Record<string, ChatToolSpec> = {
  meeting_notes: {
    runner: 'backend',
    description:
      'يحوّل نص اجتماع ملصوقاً في المحادثة إلى محضر بالقرارات والمهام والمسؤولين. استخدمها فقط عندما يلصق المستخدم كلام الاجتماع نفسه (50 حرفاً على الأقل).' +
      NEEDS_TEXT,
    props: { text: str('نص الاجتماع المفرغ كما لصقه المستخدم، دون أي إضافة منك') },
    required: ['text'],
    priceKey: 'meeting_notes',
    path: 'voice',
    body: (args, ref) => ({
      action: 'meeting',
      transcript: String(args.text ?? '').trim(),
      ...(ref ? { client_ref: ref } : {}),
    }),
    textField: 'notes',
  },
  notes: {
    runner: 'backend',
    description:
      'يحوّل نص محاضرة أو درس ملصوقاً في المحادثة إلى ملاحظات منظمة. استخدمها فقط عندما يلصق المستخدم نص المحاضرة نفسه (200 حرف و25 كلمة على الأقل).' +
      NEEDS_TEXT,
    props: { text: str('نص المحاضرة المفرغ كما لصقه المستخدم، دون أي إضافة منك') },
    required: ['text'],
    priceKey: 'voice_notes',
    path: 'voice',
    body: (args, ref) => ({
      action: 'notes',
      transcript: String(args.text ?? '').trim(),
      ...(ref ? { client_ref: ref } : {}),
    }),
    textField: 'notes',
  },
  voice_summary: {
    runner: 'backend',
    description:
      'يلخّص نص رسالة صوتية ملصوقاً في المحادثة في ملخص قصير مع المهام المطلوبة. استخدمها فقط عندما يلصق المستخدم نص الرسالة الصوتية نفسه (50 حرفاً على الأقل).' +
      NEEDS_TEXT,
    props: { text: str('نص الرسالة الصوتية المفرغ كما لصقه المستخدم، دون أي إضافة منك') },
    required: ['text'],
    priceKey: 'voice_summary',
    path: 'voice',
    body: (args, ref) => ({
      action: 'summarize',
      transcript: String(args.text ?? '').trim(),
      ...(ref ? { client_ref: ref } : {}),
    }),
    textField: 'notes',
  },
  interview: {
    runner: 'backend',
    description:
      'تدريب على مقابلة عمل: يقيّم إجابة المستخدم المكتوبة ويعطي ملاحظات ثم السؤال التالي. كل استدعاء دورة واحدة. استخدمها عندما يكتب المستخدم الوظيفة التي يتدرب عليها أو إجابته عن سؤال سابق. لا تسمع الصوت: الإجابة تُكتب في الرسالة.',
    props: {
      job: str('الوظيفة أو إعلانها كما ذكرها المستخدم'),
      answer: str('إجابة المستخدم عن آخر سؤال كما كتبها، أو طلبه بدء التدريب إن لم يجب بعد'),
      previous: str('الأسئلة وإجابات المستخدم السابقة في هذا التدريب إن وُجدت، منقولة من المحادثة كما هي'),
    },
    required: ['job', 'answer'],
    priceKey: 'voice_interview',
    path: 'voice',
    body: (args, ref) => {
      const job = String(args.job ?? '').trim().slice(0, 1500);
      const answer = String(args.answer ?? '').trim().slice(0, 2000);
      const previous = String(args.previous ?? '').trim().slice(0, 2000);
      return {
        action: 'interview',
        first: job.slice(0, 300),
        job,
        messages: [
          ...(previous
            ? [
                { role: 'user', content: 'ما دار في التدريب حتى الآن:\n' + previous },
                { role: 'assistant', content: '(…)' },
              ]
            : []),
          { role: 'user', content: answer },
        ],
        ...(ref ? { client_ref: ref } : {}),
      };
    },
    textField: 'reply',
  },
};

void obj;

// Shipped: meeting_notes, voice_summary and interview all take a pasted transcript or a typed turn.
// Held: voice_notes (the `notes` entry) is 5 credits, and voice/index.ts meters the notes branch
// before it checks whether there is audio at all, so a pasted transcript pays the audio price for a
// text job. Turn it on by adding it to STUDY_VOICE below once that branch is priced for text.
export const STUDY_VOICE: Record<string, ChatToolSpec> = {
  meeting_notes: ALL_STUDY_VOICE.meeting_notes,
  voice_summary: ALL_STUDY_VOICE.voice_summary,
  interview: ALL_STUDY_VOICE.interview,
};

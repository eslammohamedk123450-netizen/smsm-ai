// supabase/functions/ai-router/agent/routing_cases.ts
//
// The acceptance cases for routing by meaning.
//
// What this file is for. The routing stack used to be judged by whether somebody remembered to add a
// word. The owner's sentence on 14 Dec is the record: «عايز أعرف آخر بريد إلكتروني جالي إيه؟ من مين؟»
// opened nothing, because the list knew «بريدي» and «البريد» and not the bare «بريد». Adding the word
// fixed that sentence and nothing else: another phrasing, or the same sentence in English, fails the
// same way.
//
// So the contract is written down here, in the three forms he asked for: his own phrasing, a
// different Arabic phrasing, and English. Every family has at least one form the word lists miss,
// and that form must still reach the family through the door. `routing_cases_test.ts` enforces it,
// and it fails when a family loses its door, when a skill behind a door is renamed, and when a case
// that was carried by the door starts being carried by the words (which is not a regression by
// itself, but it means the door case stopped testing the door and has to be re-cut).
//
// `carrier` says which half of the routing is expected to reach the family:
//   "floor" - the message's own words open it, so the planner is offered it before any door call;
//   "door"  - the words miss it, and the family is reachable only because the door can open it.

export interface RoutingCase {
  /** Stable id: family plus the form, so a failure names the case and not a line number. */
  id: string;
  /** The family that must open. One of doorFamilyNames(). */
  family: string;
  /** Which half carries it. See the note above. */
  carrier: "floor" | "door";
  /** One skill that must be offered once the family is open. */
  skill: string;
  /** What the person actually says. */
  text: string;
  /** The owner's own sentences, checked first and reported first. */
  acceptance?: boolean;
}

/**
 * The cases. His three sentences are first, in the order he would type them, and the rest cover every
 * family in three forms.
 */
export const ROUTING_CASES: ReadonlyArray<RoutingCase> = [
  // ---------------------------------------------------------------------------------------------
  // The acceptance sentences. These three are the reason the work exists.
  // ---------------------------------------------------------------------------------------------
  {
    id: "gmail/his-own",
    family: "gmail",
    carrier: "floor",
    skill: "gmail.list_threads",
    text: "عايز أعرف آخر بريد إلكتروني جالي إيه؟ من مين؟",
    acceptance: true,
  },
  {
    id: "gmail/his-rephrased",
    family: "gmail",
    carrier: "floor",
    skill: "gmail.list_threads",
    text: "قولي آخر رسالة وصلتني في الجيميل ومين بعتها",
    acceptance: true,
  },
  {
    id: "gmail/english",
    family: "gmail",
    carrier: "floor",
    skill: "gmail.list_threads",
    text: "what's the last email I got and who sent it",
    acceptance: true,
  },
  // A phrasing with none of the mailbox words in it, and the same ask in English.
  {
    id: "gmail/door-egyptian",
    family: "gmail",
    carrier: "door",
    skill: "gmail.list_threads",
    text: "مين آخر واحد كاتبلي؟",
  },
  {
    id: "gmail/door-english",
    family: "gmail",
    carrier: "door",
    skill: "gmail.list_threads",
    text: "who wrote to me last?",
  },

  // ---------------------------------------------------------------------------------------------
  // calendar
  // ---------------------------------------------------------------------------------------------
  {
    id: "calendar/floor",
    family: "calendar",
    carrier: "floor",
    skill: "calendar.list_events",
    text: "شوف مواعيدي بكرة الصبح",
  },
  {
    id: "calendar/door-egyptian",
    family: "calendar",
    carrier: "door",
    skill: "calendar.list_events",
    text: "إيه اللي عندي النهاردة بعد الضهر؟",
  },
  {
    id: "calendar/door-english",
    family: "calendar",
    carrier: "door",
    skill: "calendar.list_events",
    text: "am I free tomorrow afternoon?",
  },

  // ---------------------------------------------------------------------------------------------
  // drive
  // ---------------------------------------------------------------------------------------------
  {
    id: "drive/floor",
    family: "drive",
    carrier: "floor",
    skill: "drive.search",
    text: "دور في الدرايف على عقد الشقة",
  },
  {
    id: "drive/door-egyptian",
    family: "drive",
    carrier: "door",
    skill: "drive.search",
    text: "فين ورقة عقد الشقة اللي على النت؟",
  },
  {
    id: "drive/door-english",
    family: "drive",
    carrier: "door",
    skill: "drive.search",
    text: "find the contract in my cloud storage",
  },

  // ---------------------------------------------------------------------------------------------
  // github
  // ---------------------------------------------------------------------------------------------
  {
    id: "github/floor",
    family: "github",
    carrier: "floor",
    skill: "github.list_pull_requests",
    text: "افتح ريبو smsm-ai وقولي آخر كوميت",
  },
  {
    id: "github/door-egyptian",
    family: "github",
    carrier: "door",
    skill: "github.list_pull_requests",
    text: "إيه آخر تعديلات على الكود بتاعي؟",
  },
  {
    id: "github/door-english",
    family: "github",
    carrier: "door",
    skill: "github.list_pull_requests",
    text: "show me the open issues on my code",
  },

  // ---------------------------------------------------------------------------------------------
  // writing
  // ---------------------------------------------------------------------------------------------
  {
    id: "writing/floor",
    family: "writing",
    carrier: "floor",
    skill: "writing.formal_email",
    text: "اكتبلي خطاب رسمي لشركة الكهرباء",
  },
  {
    id: "writing/door-egyptian",
    family: "writing",
    carrier: "door",
    skill: "writing.formal_email",
    text: "خلي النص ده يبان احترافي",
  },
  {
    id: "writing/door-english",
    family: "writing",
    carrier: "door",
    skill: "writing.formal_email",
    text: "make this sound professional",
  },

  // ---------------------------------------------------------------------------------------------
  // study
  // ---------------------------------------------------------------------------------------------
  {
    id: "study/floor",
    family: "study",
    carrier: "floor",
    skill: "study.summary",
    text: "لخص لي الفصل التاني",
  },
  {
    id: "study/door-egyptian",
    family: "study",
    carrier: "door",
    skill: "study.summary",
    text: "عايز أفهم الحتة دي من الكتاب",
  },
  {
    id: "study/door-english",
    family: "study",
    carrier: "door",
    skill: "study.summary",
    text: "help me understand this chapter",
  },

  // ---------------------------------------------------------------------------------------------
  // cv
  // ---------------------------------------------------------------------------------------------
  {
    id: "cv/floor",
    family: "cv",
    carrier: "floor",
    skill: "cv.write",
    text: "جهزلي سيرة ذاتية",
  },
  {
    // The definite article used to break both lists: «سيرة ذاتية» matched and «السيرة الذاتية» did not,
    // and that is how Arabic is written. The normaliser (arabic_normalize.ts) now carries this one
    // through the words, so it is a floor case: if it ever goes back to the door, the normaliser broke.
    id: "cv/floor-article",
    family: "cv",
    carrier: "floor",
    skill: "cv.write",
    text: "ظبطلي السيرة الذاتية",
  },
  {
    id: "cv/door-egyptian",
    family: "cv",
    carrier: "door",
    skill: "cv.write",
    text: "عايز أقدم على شغلانة، جهزلي الورق",
  },
  {
    id: "cv/door-english",
    family: "cv",
    carrier: "door",
    skill: "cv.write",
    text: "help me apply for this role",
  },

  // ---------------------------------------------------------------------------------------------
  // content
  // ---------------------------------------------------------------------------------------------
  {
    id: "content/floor",
    family: "content",
    carrier: "floor",
    skill: "content.write_post",
    text: "اكتبلي بوست عن المنتج الجديد",
  },
  {
    id: "content/door-egyptian",
    family: "content",
    carrier: "door",
    skill: "content.write_post",
    text: "عايز حاجة أنزلها على فيسبوك النهاردة",
  },
  {
    id: "content/door-english",
    family: "content",
    carrier: "door",
    skill: "content.write_post",
    text: "what should I publish on instagram today?",
  },

  // ---------------------------------------------------------------------------------------------
  // design
  // ---------------------------------------------------------------------------------------------
  {
    id: "design/floor",
    family: "design",
    carrier: "floor",
    skill: "design.logo_svg",
    text: "اعملي لوجو بسيط للمشروع",
  },
  {
    id: "design/door-egyptian",
    family: "design",
    carrier: "door",
    skill: "design.logo_svg",
    text: "عايز علامة بصرية بسيطة للمشروع",
  },
  {
    id: "design/door-english",
    family: "design",
    carrier: "door",
    skill: "design.logo_svg",
    text: "design a simple mark for my project",
  },

  // ---------------------------------------------------------------------------------------------
  // site
  // ---------------------------------------------------------------------------------------------
  {
    id: "site/floor",
    family: "site",
    carrier: "floor",
    skill: "site.build_page",
    text: "اعمل موقع للفكرة دي",
  },
  {
    id: "site/door-egyptian",
    family: "site",
    carrier: "door",
    skill: "site.build_page",
    text: "عايز صفحة تبيع المنتج ده",
  },
  {
    id: "site/door-english",
    family: "site",
    carrier: "door",
    skill: "site.build_page",
    text: "build me a page that sells this product",
  },

  // ---------------------------------------------------------------------------------------------
  // montage
  // ---------------------------------------------------------------------------------------------
  {
    id: "montage/floor",
    family: "montage",
    carrier: "floor",
    skill: "montage.plan",
    text: "عايز مونتاج للفيديو ده",
  },
  {
    id: "montage/door-egyptian",
    family: "montage",
    carrier: "door",
    skill: "montage.plan",
    text: "عايز خطة تصوير للتراي",
  },
  {
    id: "montage/door-english",
    family: "montage",
    carrier: "door",
    skill: "montage.plan",
    text: "plan the shots for my video",
  },

  // ---------------------------------------------------------------------------------------------
  // voice
  // ---------------------------------------------------------------------------------------------
  {
    id: "voice/floor",
    family: "voice",
    carrier: "floor",
    skill: "voice.meeting_notes",
    text: "عايز ملاحظات اجتماع النهاردة",
  },
  {
    id: "voice/door-egyptian",
    family: "voice",
    carrier: "door",
    skill: "voice.meeting_notes",
    text: "عندي ريكورد لاجتماع، طلّعلي اللي اتقال فيه",
  },
  {
    id: "voice/door-english",
    family: "voice",
    carrier: "door",
    skill: "voice.meeting_notes",
    text: "summarise the recording of this call",
  },

  // ---------------------------------------------------------------------------------------------
  // goals
  // ---------------------------------------------------------------------------------------------
  {
    id: "goals/floor",
    family: "goals",
    carrier: "floor",
    skill: "goals.list",
    text: "إيه أهدافي النهاردة؟",
  },
  {
    id: "goals/door-egyptian",
    family: "goals",
    carrier: "door",
    skill: "goals.list",
    text: "ساعدني ألتزم بحاجة كل يوم",
  },
  {
    id: "goals/door-english",
    family: "goals",
    carrier: "door",
    skill: "goals.list",
    text: "keep me on track with my daily habit",
  },

  // ---------------------------------------------------------------------------------------------
  // vault
  // ---------------------------------------------------------------------------------------------
  {
    id: "vault/floor",
    family: "vault",
    carrier: "floor",
    skill: "vault.list",
    text: "اعرض لي المفاتيح اللي في الخزنة",
  },
  {
    id: "vault/door-egyptian",
    family: "vault",
    carrier: "door",
    skill: "vault.list",
    text: "فين بحفظ الباسورد بتاعي بأمان؟",
  },
  {
    id: "vault/door-english",
    family: "vault",
    carrier: "door",
    skill: "vault.list",
    text: "where do I keep my credentials safely?",
  },

  // ---------------------------------------------------------------------------------------------
  // company
  // ---------------------------------------------------------------------------------------------
  {
    id: "company/floor",
    family: "company",
    carrier: "floor",
    skill: "company.state",
    text: "إيه حالة شركتي النهاردة؟",
  },
  {
    id: "company/door-egyptian",
    family: "company",
    carrier: "door",
    skill: "company.state",
    text: "عايز أمرر شغل للقسم المالي",
  },
  {
    id: "company/door-english",
    family: "company",
    carrier: "door",
    skill: "company.state",
    text: "tell the finance desk to send the invoice",
  },

  // ---------------------------------------------------------------------------------------------
  // invites
  // ---------------------------------------------------------------------------------------------
  {
    id: "invites/floor",
    family: "invites",
    carrier: "floor",
    skill: "invites.link",
    text: "هات لينك الدعوة بتاعي",
  },
  {
    id: "invites/door-egyptian",
    family: "invites",
    carrier: "door",
    skill: "invites.link",
    text: "كام واحد جه عن طريقي؟",
  },
  {
    id: "invites/door-english",
    family: "invites",
    carrier: "door",
    skill: "invites.link",
    text: "how many people signed up from my link?",
  },

  // ---------------------------------------------------------------------------------------------
  // contributions
  // ---------------------------------------------------------------------------------------------
  {
    id: "contributions/floor",
    family: "contributions",
    carrier: "floor",
    skill: "contributions.mine",
    text: "إيه مساهماتي في المنتج؟",
  },
  {
    id: "contributions/door-egyptian",
    family: "contributions",
    carrier: "door",
    skill: "contributions.mine",
    text: "إيه اللي اتحط من شغلي في المنتج؟",
  },
  {
    id: "contributions/door-english",
    family: "contributions",
    carrier: "door",
    skill: "contributions.mine",
    text: "what of mine made it into the product?",
  },

  // ---------------------------------------------------------------------------------------------
  // documents
  // ---------------------------------------------------------------------------------------------
  {
    id: "documents/floor",
    family: "documents",
    carrier: "floor",
    skill: "document.word",
    text: "اعمل ملف Word فيه ٣ سطور عن المشي",
  },
  {
    id: "documents/door-egyptian",
    family: "documents",
    carrier: "door",
    skill: "document.word",
    text: "عايز حاجة أبعتها للمدير مكتوبة",
  },
  {
    id: "documents/door-english",
    family: "documents",
    carrier: "door",
    skill: "document.word",
    text: "give me something written I can send my manager",
  },

  // ---------------------------------------------------------------------------------------------
  // reading
  // ---------------------------------------------------------------------------------------------
  {
    // The link used to be enough: URL_PATTERN pre-opened reading and offered the reader. A URL in the
    // message is a fact for the page-claim guard now, not a family decision, so this case is carried
    // by the door like the other two.
    id: "reading/door-with-link",
    family: "reading",
    carrier: "door",
    skill: "reading.link_summary",
    text: "لخص لي https://example.com/article",
  },
  {
    id: "reading/door-egyptian",
    family: "reading",
    carrier: "door",
    skill: "reading.link_summary",
    text: "شوف الصفحة دي وقولي فيها إيه",
  },
  {
    id: "reading/door-english",
    family: "reading",
    carrier: "door",
    skill: "reading.link_summary",
    text: "what does this page say?",
  },

  // ---------------------------------------------------------------------------------------------
  // media
  // ---------------------------------------------------------------------------------------------
  {
    // This case used to be carried by the words: `mediaSkillIntents` read a picture noun plus a make
    // verb and pre-opened the family. The list is gone, so the same sentence is carried by the door,
    // which is the only way into the family now.
    id: "media/door-picture",
    family: "media",
    carrier: "door",
    skill: "media.image_generate",
    text: "اعملي صورة لقطة بتشرب لبن",
  },
  {
    id: "media/door-egyptian",
    family: "media",
    carrier: "door",
    skill: "media.text_to_speech",
    text: "حوّل الكلام ده لحاجة أقدر أسمعها",
  },
  {
    id: "media/door-english",
    family: "media",
    carrier: "door",
    skill: "media.text_to_speech",
    text: "turn this text into something I can listen to",
  },
];

/** The cases the owner named himself, in his order. */
export function acceptanceCases(): ReadonlyArray<RoutingCase> {
  return ROUTING_CASES.filter((entry) => entry.acceptance === true);
}

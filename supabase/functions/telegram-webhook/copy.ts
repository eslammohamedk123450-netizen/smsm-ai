/**
 * Every word the bot itself says, in one place.
 *
 * The agent's answers come from the router; these are only the channel's own
 * lines: greeting, the linking step, the refusal for an unlinked stranger, and
 * the plain-language failures. Egyptian Arabic, because that is how this account
 * talks to smsm-ai.
 */

import { OWNED_SENTENCES, PRESSURE_ANSWER, sentenceForCode } from "../_shared/turn_failure.ts";

const LINE = "\n\n";

export const copy = {
  startUnlinked(firstName: string | null): string {
    const hello = firstName ? `أهلاً ${firstName}.` : "أهلاً.";
    return [
      hello,
      "البوت ده هو smsm-ai على تليجرام: نفس الوكيل اللي في التطبيق، بنفس ذاكرة حسابك ومهاراته، من غير ما تفتح التطبيق.",
      "محتاج تربط حسابك مرة واحدة قبل ما أقدر أرد عليك. ابعت /link وهبعتلك لينك آمن تفتحه وتسجّل دخول بحساب smsm-ai.",
    ].join(LINE);
  },

  startLinked(email: string | null): string {
    return `تمام، حسابك مربوط${
      email ? ` (${email})` : ""
    }. ابعت اللي عايزه.${LINE}/new لمحادثة جديدة، /help للقائمة، /unlink لفصل الحساب.`;
  },

  linkIssued(url: string, ttlMinutes: number): string {
    return `لينك الربط:\n${url}${LINE}بينفع مرة واحدة، وبيخلص بعد ${ttlMinutes} دقيقة. لو خلص ابعت /link تاني.`;
  },

  linkButton: "افتح صفحة الربط",

  linkAlreadyLinked(email: string | null): string {
    return `حسابك مربوط بالفعل${
      email ? ` بـ ${email}` : ""
    }. لو عايز تربط حساب تاني، ابعت /unlink الأول.`;
  },

  linkRateLimited(windowMinutes: number): string {
    return `بعتلك لينك قريب. استنى ${windowMinutes} دقيقة وابعت /link تاني.`;
  },

  refusal(): string {
    return [
      "مش هقدر أرد على الرسالة دي قبل ما أعرف مين حضرتك.",
      "البوت ده بيشتغل على حساب smsm-ai واحد بس. ابعت /link وهبعتلك لينك تربط بيه حسابك.",
    ].join(LINE);
  },

  unlinked(): string {
    return "تم فصل الحساب. مش هرد على رسايلك لحد ما تربط من جديد بـ /link.";
  },

  /** The wall, said plainly: the account exists but was never admitted, and the way in is the invite. */
  notAdmitted(): string {
    return [
      "الحساب ده لسه مش مفعّل، وسولينا بالدعوة بس دلوقتي.",
      "لو وصلك لينك دعوة، افتحه واقبله، وبعدها ابعت /link تاني وأنا هربطك على طول.",
    ].join(LINE);
  },

  notLinked(): string {
    return "مفيش حساب مربوط أصلاً. ابعت /link لو عايز تربط.";
  },

  newConversation(): string {
    return "بدأنا محادثة جديدة. ابعت اللي عايزه.";
  },

  account(email: string | null, linkedAt: string): string {
    return `الحساب المربوط: ${
      email ?? "بدون إيميل"
    }\nتاريخ الربط: ${linkedAt}${LINE}/new محادثة جديدة · /unlink فصل الحساب`;
  },

  help(): string {
    return [
      "اللي أقدر أعمله هنا:",
      "• أرد على أسئلتك بنفس الوكيل اللي في التطبيق، بنفس ذاكرة حسابك ومهاراته وأدواته.",
      "• المحادثة بتكمل من رسالة لرسالة، وتلاقيها في التطبيق في «المحادثات» باسم «تليجرام · …».",
      "• الملفات النصية (txt, md, csv, json) بقراها وأرد عليها.",
      "",
      "الأوامر: /new محادثة جديدة · /account الحساب المربوط · /unlink فصل الحساب · /help القائمة دي",
      "",
      "حدود تليجرام اللي شغال بيها: 4096 حرف في الرسالة (الردود الطويلة بتتقسم على رسايل)، رسالة واحدة كل ثانية، وملفات لحد 20 ميجا داخلة و50 ميجا خارجة.",
    ].join("\n");
  },

  unknownCommand(): string {
    return "مش فاهم الأمر ده. /help فيه اللي أقدر أعمله.";
  },

  failure: {
    // Four of these carry a next step that only exists on this channel: /link, /new, and the size
    // Telegram allows. They say what the person can do here, and they stay.
    auth(): string {
      return "مش قادر أوصل لحسابك دلوقتي. جرّب تبعت تاني. لو كرر: /unlink واربط من جديد.";
    },
    account(): string {
      return "الحساب مربوط، بس التطبيق مش قابله دلوقتي (حساب موقوف أو بياناته ناقصة). راجع حسابك من التطبيق.";
    },
    conversation(): string {
      return "تعذر فتح المحادثة. ابعت /new وجرّب تاني.";
    },
    too_long(): string {
      return "الرسالة طويلة على الوكيل. اختصرها شوية وجرّب تاني.";
    },
    // These are the same failures the app shows, so they are the same words: the bot reads the one
    // table instead of keeping a second copy of the wording.
    busy(): string {
      return OWNED_SENTENCES.request_in_progress;
    },
    maintenance(): string {
      return PRESSURE_ANSWER;
    },
    model(): string {
      return PRESSURE_ANSWER;
    },
    network(): string {
      return PRESSURE_ANSWER;
    },
    unknown(): string {
      return PRESSURE_ANSWER;
    },
  },

  /** The words for a failure the router named, so a code reads the same here and in the app. */
  failureForRouterCode(code: string): string {
    return sentenceForCode(code);
  },

  attachment: {
    photo(): string {
      return "الصور مش مدعومة من تليجرام لسه. ابعتها من التطبيق وأنا شايفها هناك.";
    },
    media(): string {
      return "الصوت والفيديو مش مدعومين من تليجرام لسه. ابعتها من التطبيق.";
    },
    tooLarge(maxMb: number): string {
      return `الملف أكبر من ${maxMb} ميجا، وده حد تليجرام للبوتات. ابعته من التطبيق.`;
    },
    unreadable(): string {
      return "مش عارف أقرا الملف ده كنص. ابعته من التطبيق.";
    },
    empty(): string {
      return "الملف فاضي.";
    },
    /** A voice note that could not be heard. One sentence, and the way forward. */
    voiceFailed(): string {
      return "مقدرتش أسمع الرسالة الصوتية دي. ممكن تكتبها؟";
    },
    /** The note was heard but had no words in it (silence, or music). */
    voiceEmpty(): string {
      return "الرسالة الصوتية دي مفيهاش كلام أقدر أسمعه. جرّب تسجّلها تاني أو اكتبها.";
    },
  },

  linkPage: {
    missing(): string {
      return "اللينك ناقص. ابعت /link في تليجرام وهبعتلك واحد جديد.";
    },
    unknown(): string {
      return "اللينك ده مش صالح. ابعت /link في تليجرام وهبعتلك واحد جديد.";
    },
    used(): string {
      return "اللينك ده استخدم قبل كده. ابعت /link لو محتاج واحد جديد.";
    },
    expired(): string {
      return "اللينك ده خلص وقته. ابعت /link وهبعتلك واحد جديد.";
    },
    tooMany(): string {
      return "محاولات كتير على اللينك ده. ابعت /link من جديد.";
    },
    badSession(): string {
      return "الدخول مكتملش. ارجع لتليجرام وابعت /link تاني.";
    },
    internal(): string {
      return "حصلت مشكلة عندنا وأنا بربط الحساب. جرّب تاني بعد شوية.";
    },
  },

  linkConfirmed(email: string | null): string {
    return `تم الربط${
      email ? ` بحساب ${email}` : ""
    }. ابعت رسالتك وأنا أرد. /help لو عايز القائمة.`;
  },
} as const;

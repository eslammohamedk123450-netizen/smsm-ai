/**
 * Every word the bot itself says, in one place.
 *
 * The agent's answers come from the router; these are only the channel's own
 * lines: greeting, the linking step, the refusal for an unlinked stranger, and
 * the plain-language failures. Egyptian Arabic, because that is how this account
 * talks to سولينا (Solina), the assistant. The product is سولينا; the company
 * behind it is Suly, so that is the name the copy uses for the account side.
 */

const LINE = "\n\n";

export const copy = {
  startUnlinked(firstName: string | null): string {
    const hello = firstName ? `أهلاً ${firstName}.` : "أهلاً.";
    return [
      hello,
      "أنا سولينا، مساعد Suly: بجاوبك بنفس ذاكرة حسابك، من غير ما تفتح التطبيق.",
      "اربط حسابك مرة واحدة عشان أبدأ: ابعت /link.",
    ].join(LINE);
  },

  startLinked(email: string | null, accountName: string | null = null): string {
    const hello = accountName ? `تمام يا ${accountName}،` : "تمام،";
    return `${hello} حسابك مربوط${
      email ? ` (${email})` : ""
    }. ابعت اللي عايزه.${LINE}/new لمحادثة جديدة، /help للقائمة، /unlink لفصل الحساب.`;
  },

  linkIssued(ttlMinutes: number): string {
    return [
      "اضغط الزرار تحت، وده كل حاجة: مفيش صفحة ولا تسجيل دخول.",
      `الزرار بيشتغل مرة واحدة، وبيخلص بعد ${ttlMinutes} دقيقة.`,
      "لو خلص وقته، ابعت /link تاني.",
    ].join("\n");
  },

  linkButton: "اربط حسابي",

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
      "أنا بشتغل على حساب واحد بس. ابعت /link وهبعتلك لينك تربط بيه حسابك.",
    ].join(LINE);
  },

  unlinked(): string {
    return "تم فصل الحساب. مش هرد على رسايلك لحد ما تربط من جديد بـ /link.";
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
      "• الرسايل الصوتية بسمعها وأرد عليها كتابة. لو عايز تسمع الرد قول «رد بصوت».",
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
    auth(): string {
      return "مش قادر أوصل لحسابك دلوقتي. جرّب تبعت تاني. لو كرر: /unlink واربط من جديد.";
    },
    account(): string {
      return "الحساب مربوط، بس التطبيق مش قابله دلوقتي (حساب موقوف أو بياناته ناقصة). راجع حسابك من التطبيق.";
    },
    conversation(): string {
      return "تعذر فتح المحادثة. ابعت /new وجرّب تاني.";
    },
    busy(): string {
      return "الطلب اللي قبله لسه شغال. استنى ثانية وجرّب تاني.";
    },
    too_long(): string {
      return "الرسالة طويلة على الوكيل. اختصرها شوية وجرّب تاني.";
    },
    maintenance(): string {
      return "الخدمة تحت الصيانة دلوقتي. جرّب بعد شوية.";
    },
    model(): string {
      return "الموديل وقع في نص الرد. جرّب تاني.";
    },
    network(): string {
      return "حصلت مشكلة في الشبكة وأنا بجيب الرد. جرّب تاني.";
    },
    unknown(): string {
      return "حصلت مشكلة وأنا بجيب الرد. جرّب تاني.";
    },
  },

  attachment: {
    photo(): string {
      return "الصور مش مدعومة من تليجرام لسه. ابعتها من التطبيق وأنا شايفها هناك.";
    },
    media(): string {
      return "الفيديو مش مدعوم من تليجرام لسه. ابعته من التطبيق.";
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
  },

  voice: {
    /** What the bot heard, quoted back as a reply to the voice note itself. */
    heard(transcript: string): string {
      const short = transcript.length > 300
        ? `${transcript.slice(0, 300)}…`
        : transcript;
      return `🎤 ${short}`;
    },
    notHeard(): string {
      return "مش قادر أسمع الرسالة الصوتية دلوقتي. ابعتها تاني أو اكتبها.";
    },
    silent(): string {
      return "الرسالة الصوتية مفيهاش كلام واضح. جرّب تاني.";
    },
    tooLong(): string {
      return "الرد أطول من 700 حرف، فمش هينفع يتقال بصوت. هكتبه.";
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

  files: {
    /**
     * Said instead of a link. The owner asked for the file itself; a link that
     * expires in an hour is worse than an honest "not this time".
     */
    notSent(): string {
      return "الملف اتعمل، بس مش قدرت أحمّله عشان أبعتهولك هنا. جرّب تطلبه تاني بعد شوية.";
    },
  },

  handoff: {
    expired(): string {
      return "الكود ده خلص وقته. افتح التطبيق واطلب كود جديد.";
    },
    used(): string {
      return "الكود ده اتستخدم قبل كده. اطلب كود جديد من التطبيق.";
    },
    unknown(): string {
      return "الكود ده مش معروف. اطلب كود جديد من التطبيق.";
    },
  },
} as const;

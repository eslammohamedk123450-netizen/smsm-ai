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
  /**
   * Signup is invite-only. A stranger gets one short human sentence and no way
   * to sign themselves up, because there is no door for them to open.
   */
  inviteOnly(): string {
    return [
      "أنا سولينا، وبشتغل بالدعوة دلوقتي.",
      "محتاج دعوة من حد بيستخدمها بالفعل: لو معاك لينك الدعوة، ابعتهولي هنا.",
    ].join(LINE);
  },

  /**
   * The invite arrived. One line on what it is, the link itself, and the honest
   * next step: the page makes the account, the app links this chat later. The
   * bot does not spend the code and does not pretend it can.
   */
  inviteReceived(url: string): string {
    return [
      "تمام، الدعوة دي شغالة. كمّل من هنا وأنا هستناك:",
      url,
      "بعد ما تخلص، تقدر تربط تليجرام من التطبيق وترجع هنا.",
    ].join("\n");
  },

  inviteBalance(
    state: { left: number; granted: number; accepted: number },
  ): string {
    if (state.granted === 0) {
      return "مفيش دعوات على حسابك لسه. لما يبقى معاك دعوة، ابعتلي وأنا أطلعلك اللينك.";
    }
    if (state.left === 0) {
      return `مفيش دعوات فاضلة: ${state.granted} اتاخدوا، و${
        state.accepted
      } سجلوا بالدعوة بتاعتك.`;
    }
    return `فاضلك ${state.left} دعوة من ${state.granted}، و${state.accepted} سجلوا بالدعوة بتاعتك.`;
  },

  inviteLink(url: string, state: { left: number }): string {
    return [
      "ده لينك دعوة واحدة:",
      url,
      state.left > 1
        ? `اللينك بيتصرف لما حد يسجل بيه، وفاضلك ${state.left} دعوة.`
        : "اللينك بيتصرف لما حد يسجل بيه، ومفيش دعوات تانية بعد كده.",
    ].join("\n");
  },

  /** The database would not say. Say that, rather than a made-up number. */
  inviteUnknown(): string {
    return "مش قادر أشوف الدعوات دلوقتي. جرّب تاني بعد شوية.";
  },

  /**
   * The person brought a real invite, but the page is not answering. Do not
   * send them a dead link: say what is happening and leave the door open.
   */
  inviteUnavailable(): string {
    return [
      copy.inviteOnly(),
      "لينك الدعوة مش شغال دلوقتي، جرّب تاني بعد شوية.",
    ].join(LINE);
  },

  /** An old link button that no longer exists, tapped by someone. */
  staleButton(): string {
    return "الزرار ده مش شغال دلوقتي.";
  },

  startLinked(email: string | null, accountName: string | null = null): string {
    const hello = accountName ? `تمام يا ${accountName}،` : "تمام،";
    return `${hello} حسابك مربوط${
      email ? ` (${email})` : ""
    }. ابعت اللي عايزه.${LINE}/new لمحادثة جديدة، /help للقائمة، /unlink لفصل الحساب.`;
  },

  linkAlreadyLinked(email: string | null): string {
    return `حسابك مربوط بالفعل${
      email ? ` بـ ${email}` : ""
    }. لو عايز تربط حساب تاني، ابعت /unlink الأول.`;
  },

  refusal(): string {
    return copy.inviteOnly();
  },

  unlinked(): string {
    return "تم فصل الحساب. لو عايز ترجع، ابعت كود الدعوة اللي معاك.";
  },

  notLinked(): string {
    return copy.inviteOnly();
  },

  newConversation(): string {
    return "بدأنا محادثة جديدة. ابعت اللي عايزه.";
  },

  account(email: string | null, linkedAt: string): string {
    return `الحساب المربوط: ${
      email ?? "بدون إيميل"
    }\nتاريخ الربط: ${linkedAt}${LINE}/new محادثة جديدة · /unlink فصل الحساب`;
  },

  /**
   * Said once, only while a long turn is still running. A person waiting should hear that something
   * is happening, not a minute of silence - but not every message is a work order. "تمام، بشتغل على
   * ده دلوقتي" on a hello is what made him say the bot treats every message as a job, so the line is
   * neutral now, and a short casual message gets no line at all.
   */
  slowTurn(): string {
    return "لحظة واحدة، بجهّز الرد.";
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
    photoFailed(): string {
      return "وصلت الصورة بس معرفتش أحفظها عندي. جرّب تبعتها تاني بعد شوية.";
    },
    fileFailed(): string {
      return "وصل الملف بس معرفتش أحفظه عندي. جرّب تبعته تاني بعد شوية.";
    },
    videoFailed(): string {
      return "وصل الفيديو بس معرفتش أحفظه عندي. جرّب تبعته تاني بعد شوية.";
    },
    media(): string {
      return "نوع الرسالة دي مش مدعوم من تليجرام لسه. ابعتها من التطبيق.";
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

  approval: {
    approveButton(): string {
      return "✅ أوافق";
    },
    cancelButton(): string {
      return "❌ ألغِ";
    },
    noPreview(): string {
      return "مفيش تفاصيل أقدر أعرضها للطلب ده، فمش هأوافق عليه من غير ما أشوفه. اطلبه من التطبيق.";
    },
    approvedToast(): string {
      return "تمام، بتنفيذ.";
    },
    cancelledToast(): string {
      return "اتلغى.";
    },
    approvedText(): string {
      return "✅ وافقت، وبينفّذ.";
    },
    cancelledText(): string {
      return "❌ اتلغى، ومفيش حاجة اتنفّذت.";
    },
    expiredToast(): string {
      return "الطلب ده مش موجود في المحادثة دلوقتي.";
    },
    expiredText(): string {
      return "الطلب ده مش موجود في المحادثة دلوقتي. اطلبه تاني.";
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

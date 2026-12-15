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
  /** Said when a file the agent built could not be handed over. It must never read as success. */
  fileNotSent(): string {
    return "الملف اتبنى بس مش قدرت أبعته هنا. جرّب تاني بعد شوية، ولو اتكرر قوللي وأنا أبعته بطريقة تانية.";
  },
  /**
   * One sentence when a turn failed before anything was said. It names no internals: the reason
   * belongs in the log, not in his chat, and it must not promise a fix it cannot make.
   */
  failureLine(): string {
    return "حصلت مشكلة عندي وأنا بجرب أخلّص ده. جرّب تاني بعد شوية.";
  },
  startUnlinked(firstName: string | null): string {
    const hello = firstName ? `أهلاً ${firstName}.` : "أهلاً.";
    return [
      hello,
      "البوت ده هو Solina على تليجرام: نفس الوكيل، بنفس ذاكرة حسابك ومهاراته.",
      "محتاج تربط حسابك مرة واحدة قبل ما أقدر أرد عليك. افتح صفحة حسابك على solina.suly.cloud، في صف تيليجرام اضغط «اعمل كود»، وابعتهولي هنا زي ما هو. ولو مش عارف، ابعت /link وأنا أقولك.",
    ].join(LINE);
  },

  startLinked(email: string | null): string {
    return `تمام، حسابك مربوط${
      email ? ` (${email})` : ""
    }. ابعت اللي عايزه.${LINE}/new لمحادثة جديدة، /help للقائمة، /unlink لفصل الحساب.`;
  },

  /**
   * Linking by code: the site mints it, he types it here.
   *
   * One copy of each sentence, and the site prints the same three the bot prints, so the words he
   * reads on the screen and in the chat cannot drift apart.
   */
  code: {
    /**
     * The first thing he reads from her after linking, so it is the first line of the
     * relationship and not a receipt: who she is, what she does with him, and one question that
     * invites him to say something. No name (he has not given one), no menu, no reception desk.
     */
    linked(): string {
      return [
        "أهلاً بيك. أنا سولينا، مساعدتك الشخصية — بكتب معاك، بقرأ ملفاتك، وبفكر معاك في أي حاجة.",
        "وإنت إيه اللي شاغلك دلوقتي؟",
      ].join("\n\n");
    },
    howTo(): string {
      return "افتح صفحة حسابك على solina.suly.cloud، في صف تيليجرام اضغط «اعمل كود»، وابعتهولي هنا زي ما هو.";
    },
    unknown(remaining: number): string {
      const left = remaining <= 0
        ? "\nقفلت المحاولات ربع ساعة. بعدها اعمل كود جديد."
        : remaining <= 2
        ? `\nفاضل ${remaining === 1 ? "محاولة واحدة" : `${remaining} محاولات`}.`
        : "";
      return `الكود ده مش موجود. اتأكد منه من صفحة حسابك على solina.suly.cloud.${left}`;
    },
    expired(): string {
      return "الكود ده خلص وقته (١٠ دقايق). اعمل واحد جديد من صفحة حسابك.";
    },
    used(): string {
      return "الكود ده اتستخدم قبل كده. اعمل واحد جديد من صفحة حسابك.";
    },
    locked(minutes: number): string {
      return `جربت كتير. استنى ${minutes} دقيقة وبعدها اعمل كود جديد.`;
    },
    alreadyLinked(): string {
      return "حسابك متوصل خلاص. لو عايز تفصل: /unlink.";
    },
    group(): string {
      return "الربط بيتعمل في الشات الخاص بس. ابعتلي الكود هنا لوحدنا.";
    },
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
      "البوت ده بيشتغل على حساب Solina واحد بس. ابعت /link وهبعتلك لينك تربط بيه حسابك.",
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

  /**
   * Voice mode: the three lines the chat itself says about it.
   *
   * They say what changed, how it looks, and how to undo it - in one line each, because he reads
   * them in a chat he asked to be a conversation.
   */
  voiceMode: {
    /** Said once, when a recording turns the mode on. */
    started(): string {
      return "وضع الصوت شغال: هسمعك وأرد عليك بصوت، وهفتكر اللي قلته. /voice off لما تحب ترجع كتابة.";
    },
    on(): string {
      return "وضع الصوت شغال. اتكلم عادي وأنا هرد عليك بصوت وهفتكر اللي قلته. /voice off يقفله.";
    },
    off(): string {
      return "قفلت وضع الصوت: هرد كتابة. ولو بعتت ريكورد هرد عليه بصوت برضه، لأن ده اللي بعتّه. /voice on يشغّله تاني.";
    },
    status(on: boolean): string {
      return on
        ? "وضع الصوت شغال دلوقتي. /voice off يقفله."
        : "وضع الصوت مقفول. /voice on يشغّله، أو ابعت ريكورد وأنا هرد بصوت.";
    },
    /** The switch itself failed. It says the mode did not change, never that it did. */
    failed(): string {
      return "مش قدرت أغير وضع الصوت دلوقتي. جرّب تاني بعد شوية.";
    },
  },

  account(email: string | null, linkedAt: string): string {
    return `الحساب المربوط: ${
      email ?? "بدون إيميل"
    }\nتاريخ الربط: ${linkedAt}${LINE}/new محادثة جديدة · /unlink فصل الحساب`;
  },

  help(): string {
    return [
      "اللي أقدر أعمله هنا:",
      "• أرد على أسئلتك بنفس الوكيل، بنفس ذاكرة حسابك ومهاراته وأدواته.",
      "• المحادثة بتكمل من رسالة لرسالة، ومحفوظة في حسابك على الموقع.",
      "• الملفات النصية (txt, md, csv, json) بقراها وأرد عليها.",
      "• ابعت ريكورد وأنا أسمعه وأرد عليك بصوت. ولو عايز كل الردود صوت: /voice on.",
      "",
      "الأوامر: /new محادثة جديدة · /voice وضع الصوت · /memory اللي فاكره عنك · /account الحساب المربوط · /unlink فصل الحساب · /help القائمة دي",
      "",
      "حدود تليجرام اللي شغال بيها: 4096 حرف في الرسالة (الردود الطويلة بتتقسم على رسايل)، رسالة واحدة كل ثانية، وملفات لحد 20 ميجا داخلة و50 ميجا خارجة.",
    ].join("\n");
  },

  /** What the account remembers, as the bot shows it. One list, the same one the site shows. */
  memory(rows: { content: string; kind: string; surface: string | null }[] | null): string {
    if (rows === null) {
      return "مش قادر أقرا الذاكرة دلوقتي. جرّب تاني بعد شوية.";
    }
    if (rows.length === 0) {
      return [
        "لسه فاضية: معنديش حاجة محفوظة عنك.",
        "أي حاجة تقولها عن نفسك (اسمك، شغلك، حاجة بتحبها) بفتكرها وأستخدمها في الموقع كمان.",
      ].join(LINE);
    }
    const KIND: Record<string, string> = {
      fact: "حقيقة",
      preference: "تفضيل",
      event: "حصل",
      task: "مهمة",
      note: "ملاحظة",
    };
    const lines = rows.slice(0, 15).map((row, index) =>
      `${index + 1}. [${KIND[row.kind] ?? row.kind}] ${row.content}`
    );
    return [
      "ده اللي فاكره عنك (نفس الذاكرة اللي في التطبيق والموقع):",
      ...lines,
      rows.length > 15 ? `وفيه ${rows.length - 15} كمان.` : "",
      "عايز تعدّل أو تمسح حاجة؟ من صفحة الذاكرة في حسابك على الموقع. أي حاجة جديدة تقولها هنا بتتضاف لوحدها.",
    ].filter(Boolean).join(LINE);
  },

  unknownCommand(): string {
    return "مش فاهم الأمر ده. /help فيه اللي أقدر أعمله.";
  },

  failure: {
    // Four of these carry a next step that only exists on this channel: /link, /new, and the size
    // Telegram allows. They say what the person can do here, and they stay.
    auth(): string {
      return "مش قادر أوصل لحسابك دلوقتي. جرّب تبعت تاني بعد شوية. لو فضلت بتحصل: ابعت /unlink وبعدها /link، واربط من جديد من اللينك اللي هيوصلك.";
    },
    account(): string {
      return "الحساب مربوط، بس مش قادر أوصله دلوقتي (حساب موقوف أو بياناته ناقصة). راجع حسابك من الموقع.";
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
    // Only reached if a turn with no message behind it ever has to speak. The handler stays silent
    // for this code; the sentence exists so the table is total, not because he should see it.
    no_message(): string {
      return "مفيش رسالة أرد عليها هنا. ابعت تاني.";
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
      return "مش قادرة أستقبل صور هنا لسه. قوللي إيه اللي في الصورة أو ابعتلي وصفها، وأنا أساعدك.";
    },
    media(): string {
      return "الصوت والفيديو مش قادرة أستقبلهم هنا لسه. ابعتلي رسالة صوتية عادية وأنا أسمعها، أو اكتبلي اللي فيها.";
    },
    tooLarge(maxMb: number): string {
      return `الملف أكبر من ${maxMb} ميجا، وده حد تليجرام للبوتات. قوللي محتاجه في إيه وأنا ألاقي طريقة أوصلهولك.`;
    },
    unreadable(): string {
      return "مش عارف أقرا الملف ده كنص.";
    },
    /** What his thread shows where a recording sat when the recording could not be heard. */
    voiceUnclearStored(): string {
      return "رسالة صوتية مش واضحة";
    },
    /** A format we do not open at all: name it, so he knows what to send instead. */
    unsupportedType(label: string): string {
      const shown = label.trim().slice(0, 40) || "الملف ده";
      return `مش بقدر أفتح ${shown} - بقرا PDF والملفات النصية. لو تقدر تصدّره PDF أو تحط الكلام هنا، أنا أكمّل على طول.`;
    },
    /** A file we did try to open and could not: that is our failure, and it is named as one. */
    couldNotOpen(name: string): string {
      return `نزّلت ${name} بس ما قدرتش أفتحه. جرّب تبعت نسخة تانية، وأنا أحاول تاني.`;
    },
    empty(): string {
      return "الملف فاضي.";
    }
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
    /** An account that signed in without an invite. It says what to do, not that something broke. */
    notAdmitted(): string {
      return "الحساب ده لسه محتاج دعوة قبل ما يشتغل. اطلب دعوة من حد جوه سولينا، وأول ما تقبلها افتح اللينك ده تاني وهيكمل الربط.";
    },
    /** The admission question could not be asked. Refusing is the safe side, and it says so plainly. */
    admissionUnavailable(): string {
      return "مش قادر أتأكد من حالة الحساب دلوقتي، فمش هربطه وأنا مش متأكد. جرّب تاني بعد شوية.";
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

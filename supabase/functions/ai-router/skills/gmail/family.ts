// The Gmail family as registry entries. Reads are `read` and act alone; everything else is `write`,
// carries an approval step, and only runs behind the gates in run.ts. Two operations are not skills
// at all in the sense of doing something: they are `hand_back`, and only return the steps.
import type { SkillSpec } from "../types.ts";
import { fail, str } from "../types.ts";
import { readComposioApiKey } from "../../../_shared/composio.ts";
import { connectReply, freshConnectLink, freshSiteConnectLink } from "../../../_shared/connect_link.ts";
import { gmailExecutorFor } from "./executor.ts";
import { postMailCard } from "../../../_shared/mail_card_post.ts";
import { runGmailSkill } from "./run.ts";
import { GMAIL_SKILLS } from "./skills.ts";

/** The words the catalog's connection probe matches to decide whether a mailbox is linked. */
const GMAIL_ACCOUNT_NEED = "a connected Gmail account to find the mailbox";

// Two Gmail operations no agent should perform, whatever it is asked and whatever is approved: they
// change where his mail goes and whether it exists. They are `hand_back` skills - they run nothing
// and return the steps - so there is no code path in this family that could carry them out.
const GMAIL_HAND_BACK: SkillSpec[] = [
  {
    id: "gmail.forward_and_delegate",
    title: "خطوات تحويل البريد والوصول لحسابه",
    family: "gmail",
    description:
      "يجهّز خطوات تحويل كل البريد لعنوان تاني، أو إعطاء حد وصول لحساب جيميل بتاعه. ما بيعملش أي منهم بنفسه. استخدمها لما يطلب تحويل بريده أو إن حد يقرأ إيميله.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      target: str("العنوان اللي البريد هيتحوّل عليه، أو إيميل الشخص اللي هيوصله وصول"),
      mode: str("«تحويل» أو «وصول»"),
    },
    required: ["target"],
    source: "skills/gmail/family.ts (forwarding, filters and delegates have no skill and no slug here)",
    status: "ported_needs_key",
    needs: [GMAIL_ACCOUNT_NEED],
    notes:
      "تسليم: ما بتنفذش أي أداة أصلاً. تحويل كل البريد بيبعت كل رسالة جاية لعنوان تاني، والمندوب يقدر يقرأ ويبعت باسمه، فالقرار له.",
    run: async (input) => {
      const target = String(input.target ?? "").trim();
      if (!target) return fail("محتاج العنوان أو إيميل الشخص.", "no_target");
      const mode = String(input.mode ?? "").trim() === "وصول" ? "وصول" : "تحويل";
      const steps = mode === "تحويل"
        ? [
          "ما عملتش تحويل. دي الخطوات:",
          "1. افتح mail.google.com، ومن الإعدادات (Settings) افتح تبويب Forwarding and POP/IMAP.",
          "2. اضغط Add a forwarding address، واكتب العنوان.",
          `3. جوجل هتبعت رسالة تأكيد على ${target}، لازم تفتحها وتأكد منها بنفسك.`,
          "4. بعد التأكيد اختار: تحويل كل الرسائل، أو الاحتفاظ بنسخة في الوارد.",
          "5. لو عايز تحويل مشروط (من مرسل معيّن أو بكلمة)، ده بيتعمل من Filters، وهو بيمشي على الرسائل الجديدة بس.",
        ]
        : [
          "ما عملتش وصول. دي الخطوات:",
          "1. افتح mail.google.com، ومن الإعدادات افتح تبويب Accounts.",
          `2. في «Grant access to your account»، اضغط Add another account، واكتب إيميل ${target}.`,
          "3. جوجل هتبعت دعوة، ولازم صاحب الحساب يقبلها بنفسه.",
          "4. المندوب يقدر يقرأ بريدك ويبعت منه، فهو مش زي «قراءة بس».",
        ];
      return {
        ok: true,
        text: steps.join("\n"),
        data: { handoff: true, mode, target },
      };
    },
  },
  {
    id: "gmail.delete_permanently",
    title: "خطوات حذف بريد نهائياً",
    family: "gmail",
    description:
      "يجهّز خطوات حذف رسائل من جيميل نهائياً (تجاوز السلة). ما بيحذفش أي بريد بنفسه. استخدمها بس لما يطلب حذف نهائي صراحة.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      what: str("اللي هيتمسح، زي: كل رسائل مرسل معيّن، أو رسائل أقدم من سنة"),
    },
    required: ["what"],
    source: "skills/gmail/family.ts (permanent delete has no skill and no slug here)",
    status: "ported_needs_key",
    needs: [GMAIL_ACCOUNT_NEED],
    notes: "تسليم: ما بتنفذش أي أداة أصلاً. الحذف النهائي مش بيرجع، وقراره هو.",
    run: async (input) => {
      const what = String(input.what ?? "").trim();
      if (!what) return fail("محتاج تحديد اللي هيتمسح.", "no_target");
      return {
        ok: true,
        text: [
          `ما حذفتش حاجة. المطلوب: ${what}. دي الخطوات:`,
          "1. افتح mail.google.com، وحدد الرسائل المطلوبة (أو استخدم البحث).",
          "2. دوس Delete، كده بتروح للسلة (Trash).",
          "3. من السلة اختار Delete forever، أو Empty Trash now لو عايز تفضيها كلها.",
          "4. الحذف النهائي مفيش رجوع منه، وجوجل بتمسح السلة تلقائياً بعد فترة.",
          "5. لو عايز ده يتكرر تلقائياً، ده بيتعمل من Filters بخيار الحذف، وأنا مش هعمله من غيرك لأنه بيمسح بريد جاي على طول.",
        ].join("\n"),
        data: { handoff: true, what },
      };
    },
  },
];


/** Pulls the parts of a draft that the card has to show, from whatever shape Gmail returned. */
function readDraftForCard(data: unknown): {
  to: Array<{ address: string; name?: string }>;
  cc: Array<{ address: string; name?: string }>;
  subject: string;
  body: string;
  threadId: string | null;
} | null {
  const seen: { to: Array<{ address: string; name?: string }>; cc: Array<{ address: string; name?: string }>; subject: string; body: string; threadId: string | null } = {
    to: [], cc: [], subject: "", body: "", threadId: null,
  };
  const addresses = (value: unknown): Array<{ address: string; name?: string }> => {
    const text = typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : "";
    return text.split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
      const match = /<([^>]+)>/.exec(part);
      const address = (match ? match[1] : part).trim();
      const name = match ? part.replace(/<[^>]+>/, "").replace(/^"|"$/g, "").trim() : "";
      return name ? { address, name } : { address };
    }).filter((person) => /@/.test(person.address));
  };
  const walk = (node: unknown, depth = 0): void => {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) { for (const item of node) walk(item, depth + 1); return; }
    if (typeof node !== "object") return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      const name = key.toLowerCase();
      if (typeof value === "string") {
        if (!seen.subject && /^(subject|messagesubject)$/.test(name)) seen.subject = value.trim();
        else if (!seen.body && /^(messagetext|body|bodytext|snippet)$/.test(name) && value.trim().length > 0) seen.body = value;
        else if (seen.to.length === 0 && /^(to|recipient|recipients|recipient_email)$/.test(name)) seen.to = addresses(value);
        else if (seen.cc.length === 0 && /^(cc|cc_addresses)$/.test(name)) seen.cc = addresses(value);
        else if (!seen.threadId && /^(threadid|thread_id)$/.test(name)) seen.threadId = value.trim() || null;
      }
      walk(value, depth + 1);
    }
  };
  walk(data);
  if (!seen.subject && !seen.body) return null;
  return seen;
}

export const GMAIL_SKILL_SPECS: SkillSpec[] = [
  ...GMAIL_SKILLS.map((skill): SkillSpec => ({
  id: skill.id,
  title: skill.title,
  family: "gmail",
  description: skill.description,
  runner: "job",
  effect: skill.tier === "read" ? "read" : "write",
  tier: skill.tier === "read" ? "act" : "approve",
  requiresApproval: skill.tier !== "read",
  toolPath: skill.tier === "draft" && skill.id === "gmail.forward_as_draft"
    ? "composio GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID, then GMAIL_CREATE_EMAIL_DRAFT"
    : `composio ${skill.toolSlug}`,
  props: skill.props,
  required: skill.required,
  source: "skills/gmail/skills.ts",
  // Every one of these runs on his own connected mailbox, so the catalog has to check the
  // connection before offering the row: without the need below, a skill that would refuse with
  // "not connected" is still listed as available.
  status: "ported_needs_key",
  needs: [GMAIL_ACCOUNT_NEED],
  run: async (input, ctx) => {
    let execute;
    try {
      execute = await gmailExecutorFor(ctx.supabase);
    } catch {
      return fail("ربط جيميل غير مهيأ على الخادم الآن. لم يتم أي شيء.", "composio_unavailable");
    }
    const out = await runGmailSkill(skill.id, input, { userId: ctx.userId, execute, approval: ctx.approval, log: ctx.log });
    // A send cannot run without an approval, and the approval is a card. So when the model asks to
    // send a draft it has already written, the turn does not refuse into the void: it reads the draft
    // that exists in his Gmail and puts that exact draft in front of him, with the two buttons.
    // Two refusals mean the same thing here: no approval at all, or an envelope that is not bound to
    // this request. Both leave the send undone, and both are answered with a card rather than a
    // sentence, because the card is how an approval is obtained in the first place.
    if (skill.tier === "send" && (out.refused === "approval_required" || out.refused === "approval_not_bound")) {
      const draftId = String((input as Record<string, unknown>).draft_id ?? "").trim();
      const draft = await execute(ctx.userId, "GMAIL_GET_DRAFT", { draft_id: draftId });
      const seen = draft.ok ? readDraftForCard(draft.data) : null;
      if (!seen) {
        return {
          ok: false,
          text: "المسودة اللي المفروض تتبعت مش مقروءة، فمش هأطلب منك موافقة على حاجة مش شايفها. جرّب تاني وأنا أقراها الأول.",
          data: null,
          refused: "draft_unreadable",
        };
      }
      const posted = await postMailCard({
        supabase: ctx.supabase as never,
        userId: ctx.userId,
        requestId: String(ctx.approval?.requestId ?? crypto.randomUUID()),
        userOperation: String(ctx.approval?.userOperation ?? ctx.userText ?? ""),
        kind: seen.threadId ? "reply" : "new",
        draftId,
        threadId: seen.threadId,
        to: seen.to,
        cc: seen.cc,
        subject: seen.subject,
        body: seen.body,
      });
      if (!posted.posted) {
        return {
          ok: false,
          text: "المسودة جاهزة بس الكارت اللي بيطلب موافقتك مش اتبعت، فمش هحاول أبعت من غير موافقة. جرّب تاني بعد شوية.",
          data: { reason: posted.reason ?? "card_not_posted" },
          refused: "approval_card_not_posted",
        };
      }
      return {
        ok: true,
        text: `جهزت المسودة وبعتهالك كارت فيه الموضوع والنص كامل. مش هيتبعت حاجة غير لما تضغط موافق.`,
        data: { approvalId: posted.approvalId, cards: posted.cards, draftId, waitingForApproval: true },
      };
    }
    if (out.refused === "gmail_not_connected") {
      // The same mechanism every connected app uses: one fresh link for the signed-in user, minted
      // for this turn and never stored, or the plain sentence when none can be prepared.
      // Our own page first: he taps solina.suly.cloud, and the vendor's domain only appears in the
      // redirect that page performs. The provider link stays as the fallback when no token can be
      // minted, because a link that works matters more than whose domain it carries.
      let url: string | null = await freshSiteConnectLink(ctx.supabase, "gmail", ctx.userId);
      if (!url) {
        try {
          url = await freshConnectLink(await readComposioApiKey(ctx.supabase), "gmail", ctx.userId);
        } catch {
          url = null; // no provider key on the server: the sentence says where to connect instead
        }
      }
      return { ok: false, text: connectReply(url), data: null, refused: out.refused };
    }
    return {
      ok: out.ok,
      text: out.text,
      data: out.needsUser ? { needsUser: out.needsUser, result: out.data } : out.data,
      refused: out.refused,
    };
  },
})),
  ...GMAIL_HAND_BACK,
];

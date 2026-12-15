// The Gmail family as registry entries. Reads are `read` and act alone; everything else is `write`,
// carries an approval step, and only runs behind the gates in run.ts. Two operations are not skills
// at all in the sense of doing something: they are `hand_back`, and only return the steps.
import type { SkillSpec } from "../types.ts";
import { fail, str } from "../types.ts";
import { readComposioApiKey } from "../../../_shared/composio.ts";
import { connectReply, freshSiteConnectLink } from "../../../_shared/connect_link.ts";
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
    subfamily: "action",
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
    subfamily: "action",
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


/** The draft id a draft-tier skill returned, from whatever shape the provider answered in. */
function createdDraftId(data: unknown): string {
  const seen: string[] = [];
  const walk = (node: unknown, depth = 0): void => {
    if (!node || depth > 6) return;
    if (Array.isArray(node)) { for (const item of node) walk(item, depth + 1); return; }
    if (typeof node !== "object") return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (typeof value === "string" && /^(draft_?id|id)$/i.test(key) && value.trim()) seen.push(value.trim());
      walk(value, depth + 1);
    }
  };
  walk(data);
  return seen[0] ?? "";
}

const addressesOf = (value: unknown): Array<{ address: string; name?: string }> => {
  const list = Array.isArray(value) ? value : [value];
  return list.map((item) => String(item ?? "").trim()).filter(Boolean).map((part) => {
    const match = /<([^>]+)>/.exec(part);
    const address = (match ? match[1] : part).trim();
    const name = match ? part.replace(/<[^>]+>/, "").replace(/^"|"$/g, "").trim() : "";
    return /@/.test(address) ? (name ? { address, name } : { address }) : null;
  }).filter((person): person is { address: string; name?: string } => person !== null);
};

/** Records what the draft holds, so the card can show it later without touching the provider. */
async function recordDraft(supabase: unknown, userId: string, skillId: string, input: Record<string, unknown>, data: unknown): Promise<void> {
  try {
    const draftId = createdDraftId(data);
    if (!draftId) return;
    const client = supabase as { from?: (table: string) => any } | null;
    if (!client?.from) return;
    await client.from("mail_drafts").insert({
      draft_id: draftId,
      user_id: userId,
      kind: skillId === "gmail.reply_in_thread" ? "reply" : "new",
      thread_id: typeof input.thread_id === "string" ? input.thread_id : null,
      to_addresses: addressesOf(input.to).map((p) => p.address),
      cc_addresses: addressesOf(input.cc).map((p) => p.address),
      subject: String(input.subject ?? ""),
      body: String(input.body ?? ""),
    });
  } catch {
    // A draft that is not recorded still exists in Gmail; only the card cannot be built from it, and
    // the send path says that plainly rather than reaching for the provider.
  }
}

/** The recorded draft for this person, or null. Reads our own table only. */
async function recordedDraft(
  supabase: unknown,
  userId: string,
  draftId: string,
): Promise<{ kind: "reply" | "new"; threadId: string | null; to: Array<{ address: string; name?: string }>; cc: Array<{ address: string; name?: string }>; subject: string; body: string } | null> {
  if (!draftId) return null;
  try {
    const client = supabase as { from?: (table: string) => any } | null;
    if (!client?.from) return null;
    const query = client.from("mail_drafts").select("kind,thread_id,to_addresses,cc_addresses,subject,body").eq("draft_id", draftId).eq("user_id", userId).limit(1);
    const { data } = await query;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;
    return {
      kind: row.kind === "reply" ? "reply" : "new",
      threadId: typeof row.thread_id === "string" ? row.thread_id : null,
      to: addressesOf(row.to_addresses),
      cc: addressesOf(row.cc_addresses),
      subject: String(row.subject ?? ""),
      body: String(row.body ?? ""),
    };
  } catch {
    return null;
  }
}

/**
 * Which part of the mailbox each tool belongs to.
 *
 * gmail is twenty-two tools and, in Arabic, 15,464 bytes of tool definition: too much to carry beside
 * the capability door and the conversation inside the planner's input ceiling. The fix is not to trim
 * the family or to give one tool an exception, it is to say which part of the mailbox a tool is for,
 * so the door opens "gmail.read" or "gmail.draft" and the whole family stays reachable one part at a
 * time. Data only: every tool is in exactly one part, and the four parts add back up to the family.
 */
export const GMAIL_SUBFAMILIES: Readonly<Record<string, "read" | "search" | "draft" | "action">> = {
  // reading one thing in full
  "gmail.read_thread": "read",
  "gmail.read_message": "read",
  "gmail.list_attachments": "read",
  "gmail.download_attachment": "read",
  // finding things
  "gmail.search": "search",
  "gmail.find": "search",
  "gmail.from_sender": "search",
  "gmail.with_attachments": "search",
  "gmail.unread": "search",
  "gmail.list_threads": "search",
  // writing something that could be sent
  "gmail.create_draft": "draft",
  "gmail.reply_in_thread": "draft",
  "gmail.forward_as_draft": "draft",
  "gmail.get_draft": "draft",
  "gmail.list_drafts": "draft",
  "gmail.send_message": "draft",
  // changing the mailbox itself
  "gmail.label_message": "action",
  "gmail.list_labels": "action",
  "gmail.mark_read": "action",
  "gmail.mark_unread": "action",
  "gmail.forward_and_delegate": "action",
  "gmail.delete_permanently": "action",
};

export const GMAIL_SKILL_SPECS: SkillSpec[] = [
  ...GMAIL_SKILLS.map((skill): SkillSpec => ({
  id: skill.id,
  title: skill.title,
  family: "gmail",
  subfamily: GMAIL_SUBFAMILIES[skill.id],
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
    const out = await runGmailSkill(skill.id, input, {
      userId: ctx.userId,
      execute,
      approval: ctx.approval,
      log: ctx.log,
      // The same row the connector path writes, so a failing Gmail skill leaves a trace we can read.
      recordFailure: async (toolSlug: string, reason: string) => {
        await ctx.supabase.rpc("suly_record_connector_failure", {
          p_fingerprint: `gmail|${toolSlug}|0|${reason}`.slice(0, 300),
          p_toolkit: "gmail",
          p_call: toolSlug,
          p_status: null,
          p_reason: reason,
        });
      },
    });
    // A send cannot run without an approval, and the approval is a card. The card is built from the
    // draft this turn recorded when it wrote it, never from a provider read: an unapproved request
    // must not reach Gmail at all, and that is what makes the refusal honest when the connection is
    // down. Two refusals land here - no approval at all, and an envelope not bound to this request.
    if (skill.tier === "send" && (out.refused === "approval_required" || out.refused === "approval_not_bound")) {
      const draftId = String((input as Record<string, unknown>).draft_id ?? "").trim();
      const recorded = await recordedDraft(ctx.supabase, ctx.userId, draftId);
      if (!recorded) {
        return {
          ok: false,
          text: "المسودة دي مش متسجلة عندي، فمش هأطلب منك موافقة على حاجة مش شايفها. اعمل المسودة هنا الأول وأنا أوريك النص كامل قبل أي إرسال.",
          data: null,
          refused: "draft_not_recorded",
        };
      }
      const posted = await postMailCard({
        supabase: ctx.supabase as never,
        userId: ctx.userId,
        requestId: String(ctx.approval?.requestId ?? crypto.randomUUID()),
        userOperation: String(ctx.approval?.userOperation ?? ctx.userText ?? ""),
        kind: recorded.kind,
        draftId,
        threadId: recorded.threadId,
        to: recorded.to,
        cc: recorded.cc,
        subject: recorded.subject,
        body: recorded.body,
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
      // Our own page only. The vendor's sign-in URL used to be the fallback here, on the reasoning
      // that a link that works beats whose domain it carries; it does not, because a vendor domain
      // in a chat is our machinery in his face. With no token minted, the sentence says where to
      // connect and no link is sent.
      const url: string | null = await freshSiteConnectLink(ctx.supabase, "gmail", ctx.userId);
      return { ok: false, text: connectReply(url), data: null, refused: out.refused };
    }
    if (out.ok && skill.tier == "draft") {
      await recordDraft(ctx.supabase, ctx.userId, skill.id, input, out.data);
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

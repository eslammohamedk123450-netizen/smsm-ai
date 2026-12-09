/**
 * A team member that really writes.
 *
 * The member gets its own brief and its personality, and nothing else: not the
 * chat, not the other members' parts. What it returns is its part of the job.
 * The call is spent from the team budget before it happens, so a member that
 * runs out of calls cannot quietly make one more.
 */
import { isRetryable, type ChatTurn, type ModelCall } from "./model_gateway.ts";
import type { MemberOutcome, TeamMember } from "./types.ts";
import type { MemberRunInput } from "./team_run.ts";

export function memberTurns(input: MemberRunInput): ChatTurn[] {
  const { team, member, slot, revision } = input;

  const system = [
    `إنت ${member.name}، واحد من فريق "${team.name}".`,
    member.personality?.trim() ? `شخصيتك: ${member.personality.trim()}` : "",
    "اكتب بالعامية المصرية، بجمل قصيرة، زي ما بتكلم صاحبك.",
    "دي صفحة تعريف بخدمة، مش بوست سوشيال ميديا: ممنوع إيموجي، ممنوع هاشتاج، ممنوع \"ابعت لنا\" أو \"كلمنا\" أو \"اللينك في البايو\"، وممنوع مبالغة زي \"تكسر الدنيا\".",
    "التزم بالشكل والنبرة اللي مكتوبين في شغلك بالظبط، ومتزوّدش عليهم.",
    "ممنوع تكتب اسم أي أداة أو شركة تقنية أو موديل، وممنوع تقول إنك ذكاء اصطناعي.",
    "ردّك هو شغلك إنت بس: من غير مقدمات، ومن غير كلام عن الفريق أو عن المهمة كلها.",
  ].filter(Boolean).join("\n");

  const lines = [slot.brief];
  if (revision) {
    lines.push(
      "",
      "ده شغلك اللي قبل كده:",
      revision.previous.trim() || "(فاضي)",
      "",
      "المراجعة رفضته للأسباب دي:",
      ...revision.notes.map((note) => `- ${note}`),
      "",
      "صلّح الأسباب دي بالظبط، وابعت النص كامل بعد التعديل.",
    );
  }

  return [
    { role: "system", content: system },
    { role: "user", content: lines.join("\n") },
  ];
}

export async function runMemberLive(input: MemberRunInput, call: ModelCall): Promise<MemberOutcome> {
  const { member, slot, revision } = input;
  const base = {
    memberId: member.id,
    memberName: member.name,
    slotKey: slot.slotKey,
    jobLabel: member.jobLabel ?? "",
  };

  const spend = input.spendOneCall();
  if (!spend.ok) {
    return {
      ...base,
      status: "failed",
      content: revision?.previous ?? "",
      calls: 0,
      error: spend.reason,
    };
  }

  const turns = memberTurns(input);
  const options = { maxTokens: member.artifactKey ? 900 : 600 };
  let calls = 0;
  let lastError = "";

  // A busy or briefly unavailable provider is not a failed teammate: one more
  // try, and the second try is paid from the same budget like the first.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (attempt > 1) {
      const again = input.spendOneCall();
      if (!again.ok) break;
    }
    calls += 1;
    try {
      const reply = await call(turns, options);
      return {
        ...base,
        status: "completed",
        content: reply.text,
        calls,
        ...(member.artifactKey ? { artifactKey: member.artifactKey } : {}),
      };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (!isRetryable(error)) break;
    }
  }

  return {
    ...base,
    status: "failed",
    content: revision?.previous ?? "",
    calls,
    error: lastError,
  };
}

/** Person-facing label for a member's part, in Arabic, never the internal job key. */
export function jobLabelOf(member: TeamMember): string {
  return member.jobLabel?.trim() || member.job.trim();
}

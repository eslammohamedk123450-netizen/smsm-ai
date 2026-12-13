// Invite and earn, in the assistant's own words.
//
// The site and the bot answer from the same row. `suly_invite_context_for` returns the person's one
// link, what is left of their allowance and who joined through it, and it makes the link when they
// have none, so the assistant never has to say "you have no link" to somebody who can invite.
//
// This module reads. It never creates an allowance, never invents a reward, and never touches the
// ledger that does not exist yet: the reward attaches on the server, in
// `suly_invite_reward_on_join`, once Solina is paid.
//
// The block is only fetched for a message that is actually about inviting (see `isInviteRequest`),
// so an ordinary turn pays nothing for it.

export interface InviteContext {
  code: string | null;
  invitesLeft: number;
  grantedTotal: number;
  acceptedTotal: number;
  recentJoins: string;
  rewardEnabled: boolean;
}

/** Where an invite link has to point: the one public address of the product, never a host name. */
export const INVITE_PUBLIC_ORIGIN = "https://solina.suly.cloud";

const INVITE_WORD = /(?:دعو[ةهاتي]|دعوات|invit|referr)/iu;
const INVITE_FOLLOW_UP = /(?:مين\s+دخل|اللي\s+دخلوا|كام\s+واحد\s+دخل|who\s+joined)/iu;

/** True only for a message that is about inviting, joining or who came in through a link. */
export function isInviteRequest(text: string): boolean {
  const value = text.normalize("NFKC").trim();
  if (value.length === 0) return false;
  return INVITE_WORD.test(value) || INVITE_FOLLOW_UP.test(value);
}

/** The link a person hands out. Built here so the site and the bot say the same address. */
export function inviteLink(code: string): string {
  return `${INVITE_PUBLIC_ORIGIN}/?invite=${encodeURIComponent(code)}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** The row the assistant answers from. `null` means the question could not be asked, not zero. */
export async function loadInviteContext(supabase: any, userId: string): Promise<InviteContext | null> {
  try {
    const { data, error } = await supabase.rpc("suly_invite_context_for", { p_user_id: userId });
    if (error) throw new Error(error.message);
    const row = asRecord(data);
    const code = typeof row.code === "string" && row.code.length > 0 ? row.code : null;
    return {
      code,
      invitesLeft: count(row.invites_left),
      grantedTotal: count(row.granted_total),
      acceptedTotal: count(row.accepted_total),
      recentJoins: typeof row.recent_joins === "string" ? row.recent_joins : "",
      rewardEnabled: row.reward_enabled === true,
    };
  } catch (error) {
    console.warn("Could not read invite context:", error instanceof Error ? error.message : String(error));
    return null;
  }
}

/**
 * The prompt block. Written as facts plus the one rule that matters: the link is the person's own
 * and is repeated exactly, and nothing about a reward is promised while the product is free.
 */
export function buildInviteContext(context: InviteContext | null): string | null {
  if (!context) return null;
  const lines: string[] = [
    "دعوة واكسب — حالة الشخص ده من نفس الصفحة اللي بيفتحها على الموقع:",
  ];
  if (context.code) {
    lines.push(`لينكه: ${inviteLink(context.code)}`);
  } else {
    lines.push("معندوش لينك دعوة دلوقتي (مفيش رصيد على حسابه).");
  }
  lines.push(`فاضل من رصيده: ${context.invitesLeft} من ${context.grantedTotal}.`);
  if (context.acceptedTotal > 0) {
    lines.push(`دخلوا بلينكه: ${context.acceptedTotal}${context.recentJoins ? ` — ${context.recentJoins}` : ""}.`);
  } else {
    lines.push("لسه محدش دخل بلينكه.");
  }
  lines.push(
    "لو سأل عن لينكه ابعتله اللينك زي ما هو بالظبط، ومتغيّرش فيه حرف. "
    + "الدعوات مجانية دلوقتي، فمتوعدش بمكافأة ولا مبلغ ولا عملة ولا تقول إن فيه رصيد بيتجمع: "
    + "المكافأة بتبدأ لما سولينا تبقى بفلوس. متقولش أسماء أنظمة داخلية ولا أرقام جداول.",
  );
  return lines.join("\n");
}

/** One call for the router: decide whether to ask, ask, and build the block. */
export async function inviteContextFor(supabase: any, userId: string, text: string): Promise<string | null> {
  if (!isInviteRequest(text)) return null;
  return buildInviteContext(await loadInviteContext(supabase, userId));
}

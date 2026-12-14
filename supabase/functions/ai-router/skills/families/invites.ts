// دعوة واكسب، من الشات.
//
// One row, two surfaces. `suly_invite_context_for` is what the site's /invites/ page
// reads and what the bot reads here, and it makes the person's one link when they
// have none, so the assistant never has to say "you have no link" to somebody who
// can invite. Nothing here creates an allowance, invents a reward, or spends one of
// his invites.
//
// Both skills read. That is deliberate, not an omission: the planning stage is told
// never to plan an invite, because handing somebody a door into his account is his
// own act. What the bot can do is answer every question about it in his own words —
// the link, what is left, and who came in through it.
import { inviteLink } from "../../../_shared/invite_context.ts";
import { fail, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";

export const INVITES_FAMILY = "invites";

interface RpcClient {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
}

interface InviteContextRow {
  code?: string | null;
  invites_left?: number | null;
  granted_total?: number | null;
  accepted_total?: number | null;
  unseen_total?: number | null;
  recent_joins?: string | null;
  reward_enabled?: boolean | null;
}

interface JoinRow {
  joined_name?: string | null;
  joined_email?: string | null;
  joined_at?: string | null;
  seen_at?: string | null;
}

function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function when(iso: unknown): string {
  const text = String(iso ?? "").trim();
  if (!text) return "";
  const at = new Date(text);
  if (Number.isNaN(at.getTime())) return text;
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      day: "numeric",
      month: "long",
      timeZone: "Africa/Cairo",
    }).format(at);
  } catch {
    return text.slice(0, 10);
  }
}

/** The link and the allowance, in the words the page uses. */
export function inviteLinkText(context: InviteContextRow | null): string {
  if (!context) return "مقدرتش أقرأ دعواته دلوقتي. جرّب تاني بعد شوية.";
  const code = typeof context.code === "string" ? context.code.trim() : "";
  const left = count(context.invites_left);
  const accepted = count(context.accepted_total);
  const joins = String(context.recent_joins ?? "").trim();
  if (!code) {
    return [
      "مفيش عنده دعوات فاضلة دلوقتي، فمفيش لينك أعمله.",
      left > 0 ? "" : "لما يبقى عنده دعوة، اللينك بيتعمل لوحده وأنا أبعتهوله.",
    ].filter((line) => line.length > 0).join("\n");
  }
  const lines = [
    `لينك الدعوة بتاعه: ${inviteLink(code)}`,
    `فاضل ${left} دعوة من ${count(context.granted_total)} · دخل من لينكه ${accepted} واحد.`,
  ];
  if (joins) lines.push(`آخر اللي دخلوا: ${joins}.`);
  lines.push(
    context.reward_enabled === true
      ? "المكافأة متفعّلة على حسابه."
      : "مفيش مكافأة متفعّلة دلوقتي، فمفيش وعد بمكافأة.",
  );
  return lines.join("\n");
}

/** Who came in through the link, newest first, in his own list. */
export function inviteJoinsText(rows: JoinRow[]): string {
  if (rows.length === 0) return "محدش دخل من لينكه لسه.";
  const lines = rows.slice(0, 20).map((row, index) => {
    const name = String(row.joined_name ?? "").trim() || String(row.joined_email ?? "").trim() || "حساب جديد";
    const at = when(row.joined_at);
    return `${index + 1}. ${name}${at ? ` — ${at}` : ""}${row.seen_at ? "" : " · لسه ما شافهوش"}`;
  });
  return [`دخل من لينكه ${rows.length} واحد:`, ...lines].join("\n");
}

export const INVITE_SKILLS: SkillSpec[] = [
  {
    id: "invites.link",
    title: "لينك الدعوة والرصيد",
    family: INVITES_FAMILY,
    description:
      "هات لينك الدعوة بتاع المستخدم ومعاه فاضله كام دعوة، وكام واحد دخل من لينكه، وهل فيه مكافأة متفعّلة. استخدمها لما يقول «ابعتلي لينك الدعوة» أو «فاضلي كام دعوة» أو «مين دخل من لينكي».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261213030000_invite_link_and_reward_seam.sql",
    status: "native",
    needs: ["invites migration applied"],
    run: async (_input, ctx): Promise<SkillResult> => {
      const { data, error } = await (ctx.supabase as RpcClient).rpc("suly_invite_context_for", {
        p_user_id: ctx.userId,
      });
      if (error) return fail("مقدرتش أقرأ دعواته دلوقتي. جرّب تاني بعد شوية.", "invites_unavailable");
      const row = (data ?? null) as InviteContextRow | null;
      if (!row) return fail("مقدرتش أقرأ دعواته دلوقتي. جرّب تاني بعد شوية.", "invites_unavailable");
      return { ok: true, text: inviteLinkText(row), data: { invite: row } };
    },
  },
  {
    id: "invites.joined",
    title: "مين دخل من لينك الدعوة",
    family: INVITES_FAMILY,
    description:
      "اعرض الناس اللي دخلوا من لينك الدعوة بتاعه: الاسم والتاريخ، ومين فيهم لسه ما شافش إنه دخل. استخدمها لما يسأل «مين دخل من لينكي» أو «كام واحد دخل».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261210090000_invite_server_tools.sql",
    status: "native",
    needs: ["invites migration applied"],
    run: async (_input, ctx): Promise<SkillResult> => {
      const { data, error } = await (ctx.supabase as RpcClient).rpc("suly_invite_joins_for", {
        p_user_id: ctx.userId,
      });
      if (error) return fail("مقدرتش أقرأ اللي دخلوا من لينكه دلوقتي. جرّب تاني بعد شوية.", "invites_unavailable");
      const rows = (Array.isArray(data) ? data : []) as JoinRow[];
      return { ok: true, text: inviteJoinsText(rows), data: { joins: rows } };
    },
  },
];

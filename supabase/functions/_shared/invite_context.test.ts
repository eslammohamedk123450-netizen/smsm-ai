import { buildInviteContext, inviteLink, isInviteRequest, loadInviteContext, type InviteContext } from "./invite_context.ts";

Deno.test("ordinary messages are not invite questions", () => {
  for (const message of ["هلا", "إزيك", "صباح الخير", "اكتبلي بوست", "اعملي صورة"]) {
    if (isInviteRequest(message)) throw new Error(`unexpected invite request: ${message}`);
  }
});

Deno.test("invite questions are detected in Arabic and English", () => {
  for (const message of [
    "هاتلي لينك الدعوة",
    "عندي كام دعوة فاضلة؟",
    "ابعتلي الدعوات",
    "مين دخل بلينكي؟",
    "send me my invite link",
    "how many invitations do I have left",
  ]) {
    if (!isInviteRequest(message)) throw new Error(`missed invite request: ${message}`);
  }
});

Deno.test("the link is the product's own address and nothing else", () => {
  const link = inviteLink("ABCDEFGHJK");
  if (link !== "https://solina.suly.cloud/?invite=ABCDEFGHJK") throw new Error(`unexpected link: ${link}`);
  if (/supabase|github|localhost/i.test(link)) throw new Error("the link must never name a provider or a host");
});

Deno.test("the block repeats the person's own link and their own numbers", () => {
  const context: InviteContext = {
    code: "ABCDEFGHJK",
    invitesLeft: 2,
    grantedTotal: 3,
    acceptedTotal: 1,
    recentJoins: "سارة",
    rewardEnabled: false,
  };
  const block = buildInviteContext(context) ?? "";
  if (!block.includes("https://solina.suly.cloud/?invite=ABCDEFGHJK")) throw new Error("link missing from the block");
  if (!block.includes("2 من 3")) throw new Error("allowance missing from the block");
  if (!block.includes("سارة")) throw new Error("the person who joined is missing");
});

Deno.test("a person with no link is told so instead of being given one", () => {
  const block = buildInviteContext({ code: null, invitesLeft: 0, grantedTotal: 0, acceptedTotal: 0, recentJoins: "", rewardEnabled: false }) ?? "";
  if (block.includes("?invite=")) throw new Error("a link was invented for somebody with none");
  if (!block.includes("معندوش لينك")) throw new Error("the no-link state is not stated");
});

Deno.test("the block forbids promising a reward while the product is free", () => {
  const block = buildInviteContext({ code: "ABCDEFGHJK", invitesLeft: 1, grantedTotal: 1, acceptedTotal: 0, recentJoins: "", rewardEnabled: false }) ?? "";
  if (!block.includes("متوعدش بمكافأة")) throw new Error("the no-reward rule is missing");
});

Deno.test("a failed read is not a zero: it returns nothing at all", async () => {
  const failing = { rpc: async () => ({ data: null, error: { message: "unavailable" } }) };
  const context = await loadInviteContext(failing, "user-1");
  if (context !== null) throw new Error("a failed read must not be reported as an empty balance");
});

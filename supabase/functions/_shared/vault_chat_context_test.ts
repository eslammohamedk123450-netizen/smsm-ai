// The vault in plain chat: the two messages the owner actually sent, and the rule that a secret is
// never asked for there.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  answerVaultChatQuestion,
  classifyVaultChatQuestion,
  planVaultChatQuestion,
  vaultChatAnswer,
  vaultChatInstruction,
} from "./vault_chat_context.ts";
import type { VaultEntry, VaultGrant } from "./user_vault.ts";

const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const SECRET = "sk-live-DO-NOT-LEAK-0123456789";

function entry(over: Partial<VaultEntry> = {}): VaultEntry {
  return {
    slotKey: "openai_api_key",
    label: "مفتاح OpenAI",
    description: null,
    allowedActions: ["openai.chat"],
    maxUses: 500,
    usesCount: 12,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    lastUsedAt: "2026-12-09T18:30:00Z",
    hasValue: true,
    ...over,
  };
}

function grant(over: Partial<VaultGrant> = {}): VaultGrant {
  return {
    grantId: "g1",
    slotKey: "openai_api_key",
    label: "مفتاح OpenAI",
    actionKey: "openai.chat",
    scope: "once",
    usesCount: 1,
    usesLimit: 1,
    status: "active",
    createdAt: "2026-12-09T18:00:00Z",
    expiresAt: null,
    lastUsedAt: "2026-12-09T18:30:00Z",
    revokedAt: null,
    ...over,
  };
}

function client(rows: { list?: unknown[]; grants?: unknown[] } = {}, fail = false) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const api = {
    calls,
    rpc: (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args });
      if (fail) return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
      if (name === "suly_service_vault_issue_link") {
        return Promise.resolve({ data: [{ link_token: "cap_tok_9", link_expires_at: "2026-12-09T22:30:00Z" }], error: null });
      }
      if (name === "suly_service_vault_list") {
        return Promise.resolve({ data: rows.list ?? [], error: null });
      }
      if (name === "suly_service_vault_list_grants") {
        return Promise.resolve({ data: rows.grants ?? [], error: null });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
  };
  return api;
}

Deno.test("the two messages the owner sent are recognised as vault questions", () => {
  assertEquals(classifyVaultChatQuestion("إيه اللي في خزنتي؟"), "list");
  assertEquals(classifyVaultChatQuestion("افتح لي خزنة الأسرار"), "open");
  assertEquals(classifyVaultChatQuestion("ايه اللي في الvault"), "list");
  assertEquals(classifyVaultChatQuestion("عامل ايه النهاردة"), null, "ordinary chat is left alone");
  assertEquals(classifyVaultChatQuestion("محتاج مفتاح OpenAI تستخدمه في الشغل"), "need_secret");
});

Deno.test("an empty vault answers with the empty line and the offer of a link, not a denial", async () => {
  const answer = await answerVaultChatQuestion({ client: client(), userId: UID, text: "إيه اللي في خزنتي؟" });
  assert(answer, "the question must be answered");
  assert(answer!.includes("خزنتك فاضية دلوقتي"), "the exact sentence the person expects");
  assert(answer!.includes("رابط"), "offers the safe way to add one");
  assert(!/مش موجودة|مافيش خزنة/.test(answer!), "never denies the feature");
});

Deno.test("a vault with entries lists scope and counts, and never a value", () => {
  const answer = vaultChatAnswer(
    [entry({ ...{ decrypted_secret: SECRET } } as unknown as Partial<VaultEntry>)],
    [grant()],
  );
  assert(answer.includes("مفتاح OpenAI"), "the label");
  assert(answer.includes("openai.chat"), "what it may be used for");
  assert(answer.includes("12 من 500"), "usage against the ceiling");
  assert(answer.includes("مرة واحدة"), "the scope the person chose");
  assert(!answer.includes(SECRET), "no stored value in the answer");
});

Deno.test("asking where the vault is gives the exact path, not a guess", async () => {
  const answer = await answerVaultChatQuestion({ client: client(), userId: UID, text: "افتح لي خزنة الأسرار" });
  assert(answer!.includes("الإعدادات ← خزنة الأسرار"), "the path a person can follow");
  assert(answer!.includes("إلغاء أي إذن") || answer!.includes("تلغي أي إذن"), "says what can be undone there");
});

Deno.test("a vault that is not switched on says so, and still says where it lives", async () => {
  const answer = await answerVaultChatQuestion({ client: client({}, true), userId: UID, text: "إيه اللي في خزنتي؟" });
  assert(answer!.includes("الإعدادات"));
  assert(answer!.includes("مش مفعّلة"), "names the real state");
  assert(!answer!.includes("فاضية"), "an unreachable vault is not an empty one");
});

Deno.test("a message that needs a secret is not answered here, and the chat line forbids asking for it", async () => {
  const answer = await answerVaultChatQuestion({
    client: client(),
    userId: UID,
    text: "محتاج مفتاح OpenAI تستخدمه في الشغل",
  });
  assertEquals(answer, null, "the model answers this one, with the rule in front of it");
  const line = vaultChatInstruction();
  assert(line.includes("خزنة الأسرار"), "chat knows the feature exists");
  assert(line.includes("ما تطلبش منه يكتبه في المحادثة"), "and that a value is never typed in chat");
  // The old line said a link is made in agent mode. The code mints it in every mode - the mint branch
  // runs before the mode check - so the claim moved to what is true and still useful: the value is
  // typed on a link page, never in the chat. Measured: the three-line version was 342 characters on
  // every chat turn; this is the same rule in one line.
  assert(line.includes("رابط إضافة"), "and where the value is actually typed");
  assert(!line.includes(SECRET));
});

Deno.test("a plain-chat ask to add a key mints one link, with its expiry, its ceiling and the rule", async () => {
  const db = client();
  const answer = await answerVaultChatQuestion({
    client: db,
    userId: UID,
    text: "عايز أضيف مفتاح OpenAI",
    webBaseUrl: "https://suly.example",
  });
  const minted = db.calls.filter((call) => call.name === "suly_service_vault_issue_link");
  assertEquals(minted.length, 1, "one link per ask, never a loop");
  assertEquals(minted[0].args.p_slot_key, "openai_api_key");
  assertEquals(minted[0].args.p_allowed_actions, ["openai.chat"], "the link allows the one action that service needs");
  assert(answer!.includes("https://suly.example/vault?token=cap_tok_9"), "the link is in the reply");
  assert(answer!.includes("مرة واحدة"), "one use");
  assert(answer!.includes("دقيقة"), "the expiry");
  assert(answer!.includes("بحد أقصى"), "the ceiling");
  assert(answer!.includes("مش هنا"), "and that the value is typed on the page, not in the chat");
});

Deno.test("an ask that names no service gets one question, and no link", async () => {
  const db = client();
  const answer = await answerVaultChatQuestion({ client: db, userId: UID, text: "عايز أضيف سر جديد" });
  assertEquals(db.calls.length, 0, "nothing is minted on a guess");
  assert(answer!.includes("لمين"), "asks which service");
  assert(!answer!.includes("token="), "no link");
});

Deno.test("using a key, or asking about one, never mints a link", async () => {
  for (const text of ["استخدم مفتاح OpenAI في المهمة دي", "إيه أفضل مفتاح API لـ OpenAI؟", "محتاج مفتاح OpenAI تستخدمه في الشغل"]) {
    const db = client();
    const answer = await answerVaultChatQuestion({ client: db, userId: UID, text });
    assertEquals(db.calls.filter((call) => call.name === "suly_service_vault_issue_link").length, 0, `no link for: ${text}`);
    assertEquals(answer, null, `the model answers this one: ${text}`);
  }
});

Deno.test("a vault that is not provisioned says so and mints nothing", async () => {
  const db = client({}, true);
  const answer = await answerVaultChatQuestion({ client: db, userId: UID, text: "عايز أضيف مفتاح GitHub" });
  assert(answer!.includes("مش مفعّلة"), "names the real state");
  assert(!answer!.includes("token="), "no link is handed over");
  assertEquals(db.calls.filter((call) => call.name === "suly_service_vault_issue_link").length, 1, "it was attempted once");
});

Deno.test("the plan for a message separates listing, minting and asking", () => {
  assertEquals(planVaultChatQuestion("إيه اللي في خزنتي؟")?.kind, "answer");
  assertEquals(planVaultChatQuestion("افتح لي خزنة الأسرار")?.kind, "answer");
  assertEquals(planVaultChatQuestion("عايز أضيف مفتاح OpenAI")?.kind, "mint");
  assertEquals(planVaultChatQuestion("ابعتلي رابط أضيف فيه توكن GitHub")?.kind, "mint");
  assertEquals(planVaultChatQuestion("عايز أضيف سر")?.kind, "ask_service");
  assertEquals(planVaultChatQuestion("عامل ايه"), null);
});

Deno.test("an add-ask that also says خزنتي mints a link, and does not fall into the list answer", async () => {
  const db = client();
  const answer = await answerVaultChatQuestion({
    client: db,
    userId: UID,
    text: "ضيف مفتاح OpenAI لخزنتي",
    webBaseUrl: "https://suly.example",
  });
  assertEquals(db.calls.filter((call) => call.name === "suly_service_vault_issue_link").length, 1);
  assert(answer!.includes("https://suly.example/vault?token=cap_tok_9"), "the reply carries the URL");
  assert(!answer!.includes("فاضية"), "not the list answer");
});

Deno.test("the second, plainer ask also mints: رابط + أضيف + الخدمة", async () => {
  const db = client();
  const answer = await answerVaultChatQuestion({
    client: db,
    userId: UID,
    text: "اعمل لي رابط أضيف منه مفتاح OpenAI بنفسي، وبعتهولي هنا",
    webBaseUrl: "https://suly.example",
  });
  assertEquals(db.calls.filter((call) => call.name === "suly_service_vault_issue_link").length, 1);
  assert(answer!.includes("token=cap_tok_9"));
});

Deno.test("in agent mode the mint still answers, and the list question goes to the tool", async () => {
  const minted = client();
  const mintAnswer = await answerVaultChatQuestion({
    client: minted,
    userId: UID,
    text: "ضيف مفتاح OpenAI لخزنتي",
    webBaseUrl: "https://suly.example",
    mode: "agent",
  });
  assert(mintAnswer!.includes("token="), "a link must reach the reply in agent mode too");

  const listed = client();
  const listAnswer = await answerVaultChatQuestion({ client: listed, userId: UID, text: "إيه اللي في خزنتي؟", mode: "agent" });
  assertEquals(listAnswer, null, "agent mode lists the vault through vault.list");
  assertEquals(listed.calls.length, 0, "and nothing is read on the server behind its back");
});

Deno.test("in agent mode an unrecognised service falls through to the agent, and chat keeps the question", async () => {
  const db = client();
  const agentAnswer = await answerVaultChatQuestion({
    client: db,
    userId: UID,
    text: "إيه اللي في الخزنة بتاعتي، وهاتلي الباسورد بتاع جوجل",
    mode: "agent",
  });
  assertEquals(agentAnswer, null, "an agent holding vault tools answers this itself, not with a fixed sentence");
  assertEquals(db.calls.length, 0, "and nothing is minted or read behind its back");

  const chatDb = client();
  const chatAnswer = await answerVaultChatQuestion({
    client: chatDb,
    userId: UID,
    text: "إيه اللي في الخزنة بتاعتي، وهاتلي الباسورد بتاع جوجل",
    mode: "chat",
  });
  assert(chatAnswer!.includes("السر لمين"), "plain chat still asks which service");
  assertEquals(chatDb.calls.length, 0);
});

Deno.test("a mint reports the service to the caller and hands it no link", async () => {
  const db = client();
  const seen: Array<{ slotKey: string; label: string; action: string }> = [];
  const answer = await answerVaultChatQuestion({
    client: db,
    userId: UID,
    text: "ضيف مفتاح OpenAI لخزنتي",
    webBaseUrl: "https://suly.example",
    onMint: (mint) => { seen.push(mint); },
  });
  assertEquals(seen.length, 1);
  assertEquals(seen[0].slotKey, "openai_api_key");
  assert(seen[0].label.length > 0);
  assert(answer!.includes("token=cap_tok_9"), "the link still reaches the reply");
  assert(!JSON.stringify(seen[0]).includes("cap_tok_9"), "the record never carries the link");
});

Deno.test("a failed mint reports nothing and mints nothing", async () => {
  const db = client();
  let called = 0;
  const failing = {
    rpc: async () => ({ data: null, error: { message: "vault_missing" } }),
    from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: () => ({ data: [], error: null }) }) }) }) }),
  } as never;
  const answer = await answerVaultChatQuestion({
    client: failing,
    userId: UID,
    text: "ضيف مفتاح OpenAI لخزنتي",
    webBaseUrl: "https://suly.example",
    onMint: () => { called += 1; },
  });
  assert(answer!.includes("مش مفعّلة"), "the reply names the vault as not provisioned");
  assertEquals(called, 0);
  assertEquals(db.calls.length, 0);
});

Deno.test("the vault instruction forbids an invitation to type a secret, in any wording", () => {
  // 15 Dec, live: «هاتلي الباسورد بتاع جوجل» was answered «قولي فين عشان أقدر أساعدك». The old line
  // forbade asking for the secret and this asked for its location, so the rule has to name the
  // invitations, not the noun. It also has to make the service name part of the answer.
  const line = vaultChatInstruction();
  assert(line.includes("ممنوع"), "the prohibition is stated");
  assert(line.includes("قولي فين"), "the exact invitation that shipped is named as forbidden");
  assert(line.includes("اكتب") && line.includes("ابعتلي"), "the other invitations are named too");
  assert(line.includes("ما حدش يقدر يقراه"), "and why: nobody can read a saved secret back");
  assert(line.includes("اذكري الخدمة"), "the service he named is named back to him");
});

Deno.test("a question about a stored key is not read as a request to add one", () => {
  // 15 Dec: «عندي مفتاح OpenAI في الخزنة؟» planned as a mint, issued a capture link, and the good
  // answer - name the service and ask which one - was never reached. The verb «خزن» matched inside
  // the noun «الخزنة», so a question about the vault read as a request to store something in it.
  const plan = planVaultChatQuestion("عندي مفتاح OpenAI في الخزنة؟");
  assert(plan?.kind !== "mint", `a question must not mint, got ${JSON.stringify(plan)}`);
  assert(planVaultChatQuestion("ضيف مفتاح OpenAI لخزنتي")?.kind === "mint", "an add is still an add");
});

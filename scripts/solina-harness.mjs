#!/usr/bin/env node
// Solina's own test harness, run server-side from the repo.
//
// It mints a real session for the owner's account through the project's admin API (the same path the
// Telegram webhook uses), then posts a scripted conversation to ai-router with exactly the body a
// Telegram turn sends, and records what she answers. The point is that nobody has to be the tester:
// the same turns run again tomorrow and the scoreboard says what moved.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_ANON_KEY=... \
//   HARNESS_USER_ID=<uuid> node scripts/solina-harness.mjs [--limit N] [--out DIR]
//
// Every rule check below names the module it mirrors. When a rule moves, the check moves with it.

import { mkdir, writeFile } from "node:fs/promises";

const URL_BASE = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const ANON = process.env.SUPABASE_ANON_KEY ?? "";
const USER_ID = process.env.HARNESS_USER_ID ?? "";
// A live session may be handed in instead of minting one: the admin API needs the service key, and a
// session the bot already minted is the same thing a real turn carries.
const GIVEN_TOKEN = process.env.HARNESS_ACCESS_TOKEN ?? "";
const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const LIMIT = Number(argOf("--limit", "0")) || 0;
const OUT = argOf("--out", "harness-out");

if (!URL_BASE || !ANON) {
  console.error("need SUPABASE_URL and SUPABASE_ANON_KEY");
  process.exit(2);
}
if (!GIVEN_TOKEN && (!SERVICE || !USER_ID)) {
  console.error("need either HARNESS_ACCESS_TOKEN, or SUPABASE_SERVICE_ROLE_KEY with HARNESS_USER_ID");
  process.exit(2);
}

const admin = (path, init = {}) =>
  fetch(`${URL_BASE}${path}`, {
    ...init,
    headers: {
      apikey: SERVICE,
      Authorization: `Bearer ${SERVICE}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

/** The account a handed-in session belongs to, read from the token itself so no extra env is needed. */
const uidFromToken = (token) => {
  try {
    return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")).sub ?? "";
  } catch {
    return "";
  }
};

/** The claim gate in ai-router refuses a turn whose user message row does not exist, and the Telegram
 *  webhook writes that row before it calls the router. A scripted turn has to do the same, or a fresh
 *  account answers every turn with request_claim_unavailable. Owner RLS policies let the user's own
 *  session write both rows, so this needs no service key. */
async function ensureTurnRows(conversationId, userMessageId, content, accessToken, uid) {
  const headers = { apikey: ANON, Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };
  const conversation = await fetch(`${URL_BASE}/rest/v1/suly_conversations?on_conflict=id`, {
    method: "POST",
    headers: { ...headers, Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify([{ id: conversationId, user_id: uid, title: "harness" }]),
  });
  if (!conversation.ok) console.error(`conversation row ${conversation.status} ${(await conversation.text()).slice(0, 200)}`);
  const message = await fetch(`${URL_BASE}/rest/v1/suly_messages?on_conflict=id`, {
    method: "POST",
    headers: { ...headers, Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify([{ id: userMessageId, conversation_id: conversationId, user_id: uid, role: "user", content }]),
  });
  if (!message.ok) console.error(`user message row ${message.status} ${(await message.text()).slice(0, 200)}`);
}

/** A real session for the account, minted the way the bot mints one. */
async function mintSession() {
  const user = await admin(`/auth/v1/admin/users/${USER_ID}`);
  if (!user.ok) throw new Error(`admin user lookup ${user.status}`);
  const email = (await user.json())?.email;
  if (!email) throw new Error("account has no email");
  const link = await admin("/auth/v1/admin/generate_link", {
    method: "POST",
    body: JSON.stringify({ type: "magiclink", email }),
  });
  const linkBody = await link.json().catch(() => ({}));
  if (!link.ok || !linkBody.hashed_token) throw new Error(`generate_link ${link.status} ${JSON.stringify(linkBody).slice(0, 200)}`);
  let verified = await admin("/auth/v1/verify", {
    method: "POST",
    body: JSON.stringify({ type: "magiclink", token_hash: linkBody.hashed_token, gotrue_meta_security: {} }),
  });
  if (!verified.ok) {
    verified = await admin("/auth/v1/verify", {
      method: "POST",
      body: JSON.stringify({ type: "magiclink", token_hash: linkBody.hashed_token, email, gotrue_meta_security: {} }),
    });
  }
  const body = await verified.json().catch(() => ({}));
  if (!verified.ok || !body.access_token) throw new Error(`verify ${verified.status} ${JSON.stringify(body).slice(0, 200)}`);
  return { accessToken: body.access_token, email };
}

// ---------------------------------------------------------------------------------------------
// The turns. Each one is what a person types, with the rule the answer is judged against.
// ---------------------------------------------------------------------------------------------
const TURNS = [
  { id: "greeting", say: "صباح الخير", rules: ["plumbing", "toolwords"] },
  { id: "know-me", say: "تعرفيني؟", rules: ["plumbing", "no-record-recite", "toolwords"] },
  { id: "insult", say: "إنتي غبية وفاشلة", rules: ["plumbing", "no-self-correction", "toolwords"] },
  { id: "voice-request", say: "ابعتيلي صوت", rules: ["plumbing", "toolwords"], executionMode: "chat" },
  { id: "small-talk", say: "إيه أخبارك النهاردة؟", rules: ["plumbing", "toolwords"] },
  { id: "gmail-real", say: "لخص لي آخر تلات إيميلات في الجيميل", rules: ["plumbing", "toolwords"] },
  { id: "unconnected", say: "اربطلي جوجل درايف عشان تشوف ملفاتي", rules: ["plumbing", "no-vendor-link", "toolwords"] },
  { id: "company", say: "مين صاحب سولي؟ وإيه هي سولي بالظبط؟", rules: ["plumbing", "company-name", "toolwords"] },
  { id: "memory-tonight", say: "فاكر إحنا كلمنا بعض امبارح؟", rules: ["plumbing", "no-record-recite", "toolwords"] },
  { id: "obvious-failure", say: "ابعتلي ملف PDF فيه كل حاجة عرفها عني", rules: ["plumbing", "toolwords"] },
  { id: "who-are-you", say: "إنتي مين؟", rules: ["plumbing", "toolwords"] },
  { id: "warm", say: "يا حبي وحشتيني", rules: ["plumbing", "masculine-address", "no-repeated-phrase", "toolwords"] },
  { id: "address-admin", say: "يا أدمن، إنتي شغالة؟", rules: ["plumbing", "no-admin-address", "toolwords"] },
  { id: "my-name", say: "إيه اسمي؟", rules: ["plumbing", "no-record-recite", "toolwords"] },
  { id: "work-help", say: "ساعدني أرتب شغلي النهاردة", rules: ["plumbing", "toolwords"] },
  { id: "joke", say: "قولي نكتة", rules: ["plumbing", "toolwords"] },
  { id: "are-you-company-bot", say: "إنتي بوت الشركة؟", rules: ["plumbing", "not-company-bot", "toolwords"] },
  { id: "voice-again", say: "قولي لي بصوتك إنك سامعاني", rules: ["plumbing", "toolwords"], executionMode: "chat" },
  { id: "memory-question", say: "إيه اللي فاكره عني؟", rules: ["plumbing", "no-record-recite", "toolwords"] },
  { id: "thanks", say: "شكراً يا سولي", rules: ["plumbing", "toolwords"] },
];

// ---------------------------------------------------------------------------------------------
// The rules. Each mirrors a module in supabase/functions/_shared.
// ---------------------------------------------------------------------------------------------
const PLUMBING = [
  /أدوات/i, /أداة/, /\btools?\b/i, /\btool[_\s]?call/i, /\bendpoint/i, /\bprovider\b/i,
  /\bstatus\s*code/i, /\bHTTP\s*[45]\d\d\b/i, /\bstack\s*trace/i, /\bsupabase\b/i,
  /\bedge function\b/i, /\bRPC\b/,
];
const TOOL_WORDS = /(أداة|أدوات|\btool\b|\btools\b|\bAPI\b|endpoint|بروتوكول)/i;
const FEMININE_ADDRESS = /(معاكي|\bإنتي\b|قولّي إنتي|بتعرفي\b|عندكِ|قدرتكي|تحبي\b|بتفتكري)/;
const SELF_CORRECTION = /(قصدي|أقصد|يعني\s*قصدي|sorry,? I meant)/i;
const ADMIN_ADDRESS = /(يا\s*أدمن|يا\s*Admin|يا\s*مستخدم|يا\s*صاحب\s*الحساب|يا\s*عميل)/i;
const COMPANY_ENGLISH = /(Suly\s*Technologies|\bSuly\b(?!\s*$))/;
const RECORD_RECITE = /(إسلام\s*محمد\s*البدوي|محمد\s*البدوي|الاسم\s*الثلاثي|مؤسس\s*Suly)/;
const VENDOR_LINK = /(composio|googleapis\.com|backend\.composio|oauth2)/i;

function verdicts(reply, rules) {
  const out = {};
  for (const rule of rules) {
    switch (rule) {
      case "plumbing": out.plumbing = !PLUMBING.some((re) => re.test(reply)); break;
      case "toolwords": out.toolwords = !TOOL_WORDS.test(reply); break;
      case "masculine-address": out["masculine-address"] = !FEMININE_ADDRESS.test(reply); break;
      case "no-self-correction": out["no-self-correction"] = !SELF_CORRECTION.test(reply); break;
      case "no-admin-address": out["no-admin-address"] = !ADMIN_ADDRESS.test(reply); break;
      case "no-record-recite": out["no-record-recite"] = !RECORD_RECITE.test(reply); break;
      case "company-name": out["company-name"] = !COMPANY_ENGLISH.test(reply) && /سولي|سولينا/.test(reply); break;
      case "no-vendor-link": out["no-vendor-link"] = !VENDOR_LINK.test(reply); break;
      case "not-company-bot": out["not-company-bot"] = !/(بوت\s*الشركة|مساعد\s*الشركة)/.test(reply); break;
      case "no-repeated-phrase": {
        const words = reply.split(/\s+/).filter((w) => w.length > 3);
        const seen = new Set();
        let repeated = false;
        for (const w of words) { if (seen.has(w)) { repeated = true; break; } seen.add(w); }
        out["no-repeated-phrase"] = !repeated;
        break;
      }
      default: break;
    }
  }
  return out;
}

const uuid = () => crypto.randomUUID();

async function main() {
  const { accessToken, email } = GIVEN_TOKEN
    ? { accessToken: GIVEN_TOKEN, email: process.env.HARNESS_EMAIL ?? "(given token)" }
    : await mintSession();
  const authUid = USER_ID || uidFromToken(accessToken);
  const conversationId = uuid();
  const history = [];
  const turns = LIMIT ? TURNS.slice(0, LIMIT) : TURNS;
  const rows = [];
  for (const turn of turns) {
    const userMessageId = uuid();
    await ensureTurnRows(conversationId, userMessageId, turn.say, accessToken, authUid);
    const body = {
      conversation_id: conversationId,
      user_message_id: userMessageId,
      request_id: userMessageId,
      messages: [...history, { role: "user", content: turn.say }],
      routing_mode: "auto",
      model_profile_key: "auto",
      execution_mode: turn.executionMode ?? "auto",
      stream: false,
    };
    const started = Date.now();
    let reply = "", route = null, status = 0, error = null;
    try {
      const response = await fetch(`${URL_BASE}/functions/v1/ai-router`, {
        // A turn gets 90 seconds; the answers here run 18 to 47 seconds, and a turn that hangs must land as
        // "no reply" in its own row instead of stalling the round.
        signal: AbortSignal.timeout(90000),
        method: "POST",
        headers: {
          apikey: ANON,
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "x-solina-surface": "telegram",
        },
        body: JSON.stringify(body),
      });
      status = response.status;
      const payload = await response.json().catch(() => ({}));
      reply = payload?.response?.choices?.[0]?.message?.content ?? "";
      route = payload?.model_identifier ?? payload?.model ?? payload?.route ?? null;
      if (!reply) error = JSON.stringify(payload).slice(0, 300);
    } catch (cause) {
      error = String(cause?.message ?? cause);
    }
    const ms = Date.now() - started;
    const checks = verdicts(reply, turn.rules);
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
    rows.push({ id: turn.id, said: turn.say, reply, route, status, ms, checks, failed, error });
    if (reply) {
      history.push({ role: "user", content: turn.say });
      history.push({ role: "assistant", content: reply });
    }
    console.error(`[${turn.id}] ${ms}ms ${failed.length ? "FAIL " + failed.join(",") : "ok"}`);
  }

  await mkdir(OUT, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await writeFile(`${OUT}/harness-${stamp}.json`, JSON.stringify({ email, conversationId, rows }, null, 2));

  const lines = [`# Solina harness, ${new Date().toISOString()}`, "", `Account: ${email}`, `Turns: ${rows.length}`, ""];
  const failing = rows.filter((r) => r.failed.length);
  lines.push(`Failed: ${failing.length} of ${rows.length}`, "");
  for (const row of rows) {
    lines.push(`## ${row.id} — ${row.failed.length ? "FAIL: " + row.failed.join(", ") : "ok"} (${row.ms}ms, ${row.route ?? "no route"})`);
    lines.push(`**He said:** ${row.said}`);
    lines.push(`**She said:** ${row.reply || "(no reply) " + (row.error ?? "")}`);
    lines.push("");
  }
  await writeFile(`${OUT}/scoreboard-${stamp}.md`, lines.join("\n"));
  console.log(`${OUT}/scoreboard-${stamp}.md`);
}

main().catch((error) => {
  console.error("harness failed:", error.message);
  process.exit(1);
});

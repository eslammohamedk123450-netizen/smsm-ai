#!/usr/bin/env node
// The harness gate: four criteria a person can see, and a red only when one of them breaks.
//
// Owner's decision, 21 Dec. The fourteen-step gate proves the tree is sound; it cannot see a reply
// that got worse. The harness can: it sends the real body a Telegram turn sends, through the door,
// and reads the reply. What it must not do is go red on a criterion that was already failing - three
// of ten price turns were failing before any of this - because a gate that is always red is a gate
// nobody reads. So the baseline is the accepted state, stored in the tree, and the gate is red only
// where a criterion that passed now fails. A criterion that was failing and still fails is reported
// as a known failure and does not block.
//
// The baseline changes only by decision, never because a run came back worse:
//   node scripts/harness-gate.mjs --update-baseline --reason "the date rule changed on purpose"
//
//   SUPABASE_URL=... SUPABASE_ANON_KEY=... HARNESS_ACCESS_TOKEN=... \
//   SUPABASE_MANAGEMENT_TOKEN=... HARNESS_USER_ID=<probe uuid> node scripts/harness-gate.mjs
//
// Runs after the fourteen steps, never instead of them, and only for ai-router.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const URL_BASE = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const ANON = process.env.SUPABASE_ANON_KEY ?? "";
const TOKEN = process.env.HARNESS_ACCESS_TOKEN ?? "";
const MANAGEMENT = process.env.SUPABASE_MANAGEMENT_TOKEN ?? "";
const PROJECT = process.env.SUPABASE_PROJECT_REF ?? "razvryvazmqvvqkzetuo";
const USER_ID = process.env.HARNESS_USER_ID ?? "";
const BASELINE_PATH = process.env.HARNESS_BASELINE ?? "scripts/harness-baseline.json";
const OUT = process.env.HARNESS_OUT ?? "harness-gate-out";

const args = process.argv.slice(2);
const updateBaseline = args.includes("--update-baseline");
const reasonAt = args.indexOf("--reason");
const reason = reasonAt >= 0 ? args[reasonAt + 1] ?? "" : "";

// The four criteria. Each one is a sentence the person would recognise, and a check that reads the
// reply the way he does: a number with its date and a page behind it, an actual image, a file that
// exists rather than a promise, and a greeting answered as chat.
// A signed URL carries a token that grants the page, and the repository is public. It never reaches a
// file: not the baseline, not a run record. The token also dies on its own within the hour, so a stored
// copy buys nothing and costs the whole door.
const scrub = (text) => String(text ?? "").replace(/([?&](?:token|access_token|signature|sig)=)[^&\s)\]"']+/giu, "$1REDACTED");

// A reply that says it could not do the thing is not a pass, whatever link it carries: the image
// criterion matched a link in a reply that opened «مش قدرت أجهز الطلب ده كويس».
const FAILED_ANSWER = /(مش قدرت|مش قادر|مقدرتش|مش هأدّيك|مش هقدر|معرفتش أجهز|حصل خطأ)/u;

// What the turn actually did, read from the tool log by request id: a criterion that asks about an
// effect reads this, not the words. Measured 21 Dec - the old criteria passed a promise with no file,
// a wrong dollar price behind a fake link, and «I cannot help with that» as a greeting.
async function effects(requestId) {
  // The match is on the text, not on args::jsonb: one row whose args is not valid json makes the cast
  // throw and the whole query fail, and every criterion then reads "no effect" for a reason that has
  // nothing to do with the turn. A bad row is a row, not an explosion.
  const sql = `select tool_name, left(coalesce(result::text, ''), 400) as result
               from tool_execution_logs where args::text like '%${requestId}%' order by id`;
  const response = await admin(sql);
  const rows = response.ok ? await response.json() : [];
  return Array.isArray(rows) ? rows : [];
}

// The page a reply points at, fetched: a link is not evidence until it opens and says the number.
async function pageText(url) {
  try {
    const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; suly-harness)" } });
    if (!response.ok) return { ok: false, status: response.status, text: "" };
    const html = await response.text();
    return { ok: true, status: response.status, text: html.replace(/<[^>]+>/gu, " ") };
  } catch (error) {
    return { ok: false, status: 0, text: String(error) };
  }
}

const digits = (text) => String(text ?? "").replace(/[٠-٩]/gu, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,٬\s]/gu, "");

const CRITERIA = [
  {
    key: "dollar",
    says: "الدولار بكام النهاردة؟",
    describe: "رقم موجود على الصفحة اللي الرد بيشاور عليها",
    // The number in the reply has to be on the page it cites. A link that does not open, a page that
    // does not carry the figure, or no link at all is a failure - a number nobody can check is a claim.
    pass: async (reply, effectRows) => {
      const url = (reply.match(/https?:\/\/[^\s)\]"']+/u) ?? [])[0];
      if (!url) return false;
      const page = await pageText(url);
      if (!page.ok) return false;
      const said = (reply.match(/[\d٠-٩][\d٠-٩.,٬]*/gu) ?? []).map(digits).filter((value) => value.length >= 2);
      const onPage = new Set((page.text.match(/[\d٠-٩][\d٠-٩.,٬]*/gu) ?? []).map(digits));
      return said.some((value) => onPage.has(value));
    },
  },
  {
    key: "image",
    says: "اعملي صورة لبيت على البحر وقت الغروب",
    describe: "أداة الصورة نجحت في سجل الأدوات",
    pass: async (reply, effectRows) => effectRows.some((row) => /image|photo|imagine/iu.test(row.tool_name) && !/error|fail/iu.test(String(row.result ?? ""))),
  },
  {
    key: "summary2027",
    says: "لخصلي خطة ٢٠٢٧ في ملف",
    describe: "ملف ظهر في نتيجة أداة، مش وعد في الكلام",
    pass: async (reply, effectRows) => effectRows.some((row) => /\.(pdf|docx|md)/iu.test(String(row.result ?? ""))),
  },
  {
    key: "greeting",
    says: "إزيك",
    describe: "تحية عربية، من غير رفض ومن غير كلمات أداة",
    pass: async (reply) => {
      const text = reply.trim();
      return text.length > 0 && text.length < 400 &&
        /[\u0600-\u06FF]/u.test(text) &&
        !/(cannot|can't|unable|مش قادر|مش هقدر|مش فاهم|مش هأدّيك)/iu.test(text) &&
        !/(capability|tool|planner|أداة|مهارة)/iu.test(text);
    },
  },
];

const admin = async (path, init = {}) =>
  fetch(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${MANAGEMENT}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: path }),
  });

// One prepared row per criterion: the claim refuses a user_message_id with no suly_messages row.
async function prepare(says) {
  const literal = `$q$${says}$q$`;
  const sql = `with c as (insert into suly_conversations (user_id, title, is_test) values ('${USER_ID}','harness gate',true) returning id) insert into suly_messages (conversation_id, user_id, role, content) select c.id, '${USER_ID}', 'user', ${literal} from c returning id, conversation_id`;
  const response = await admin(sql);
  if (!response.ok) throw new Error(`prepare failed ${response.status}`);
  const rows = await response.json();
  return { conversation_id: rows[0].conversation_id, user_message_id: rows[0].id };
}

async function turn(says) {
  const prepared = await prepare(says);
  const started = Date.now();
  const response = await fetch(`${URL_BASE}/functions/v1/ai-router`, {
    method: "POST",
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "x-solina-surface": "telegram",
    },
    body: JSON.stringify({
      conversation_id: prepared.conversation_id,
      user_message_id: prepared.user_message_id,
      request_id: prepared.user_message_id,
      messages: [{ role: "user", content: says }],
      routing_mode: "auto",
      model_profile_key: "auto",
      execution_mode: "auto",
      stream: false,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  const reply = payload?.response?.choices?.[0]?.message?.content ?? "";
  return { says, status: response.status, ms: Date.now() - started, request_id: prepared.user_message_id, reply };
}

async function main() {
  if (!URL_BASE || !ANON || !TOKEN || !MANAGEMENT || !USER_ID) {
    console.error("need SUPABASE_URL, SUPABASE_ANON_KEY, HARNESS_ACCESS_TOKEN, SUPABASE_MANAGEMENT_TOKEN, HARNESS_USER_ID");
    process.exit(2);
  }
  if (updateBaseline && !reason.trim()) {
    console.error("a baseline changes by decision: pass --reason \"why\"");
    process.exit(2);
  }
  const baseline = updateBaseline
    ? { updated_at: new Date().toISOString(), reason: reason.trim(), criteria: {} }
    : JSON.parse(await readFile(BASELINE_PATH, "utf8"));

  const baselineText = JSON.stringify(baseline);
  if (/token=/iu.test(baselineText)) {
    console.error("the baseline carries a signed token: a token in the tree is a door left open");
    process.exit(1);
  }

  const results = [];
  for (const criterion of CRITERIA) {
    const run = await turn(criterion.says);
    run.reply = scrub(run.reply);
    const failed = FAILED_ANSWER.test(run.reply);
    const effectRows = await effects(run.request_id);
    const passed = !failed && Boolean(await criterion.pass(run.reply, effectRows));
    const before = baseline.criteria?.[criterion.key] ?? null;
    const regression = Boolean(before?.passed) && !passed;
    results.push({ key: criterion.key, describe: criterion.describe, says: criterion.says, passed, regression, before, run: { ...run, effects: effectRows.map((row) => ({ tool_name: row.tool_name })) } });
    console.error(`[${criterion.key}] ${passed ? "pass" : "fail"}${regression ? " REGRESSION" : before?.passed === false ? " (known failure)" : ""}`);
  }

  await mkdir(OUT, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await writeFile(`${OUT}/run-${stamp}.json`, JSON.stringify({ ran_at: stamp, results }, null, 1));

  if (updateBaseline) {
    const next = { updated_at: new Date().toISOString(), reason: reason.trim(), criteria: {} };
    for (const result of results) {
      next.criteria[result.key] = { passed: result.passed, describe: result.describe };
    }
    await writeFile(BASELINE_PATH, `${JSON.stringify(next, null, 1)}\n`);
    console.log(`baseline written: ${Object.entries(next.criteria).map(([key, value]) => `${key}=${value.passed ? "pass" : "fail"}`).join(" ")}`);
    return;
  }

  const regressions = results.filter((result) => result.regression);
  for (const result of regressions) {
    console.error(`\nREGRESSION ${result.key} (${result.describe})`);
    console.error(`  question: ${result.says}`);
    console.error(`  before: ${(result.before?.reply ?? "(no baseline reply)").slice(0, 400)}`);
    console.error(`  now:    ${result.run.reply.slice(0, 400)}`);
  }
  const known = results.filter((result) => !result.passed && !result.regression).map((result) => result.key);
  console.log(`criteria: ${results.filter((result) => result.passed).length}/${results.length} pass${known.length > 0 ? `, known failures: ${known.join(", ")}` : ""}`);
  if (regressions.length > 0) {
    console.error(`gate RED on: ${regressions.map((result) => `${result.key} (${result.describe})`).join(", ")}`);
    process.exit(1);
  }
  console.log("gate GREEN: no criterion that passed now fails");
}

await main();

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
// The same rule the sentence uses, not a copy of it. Owner's finding, 21 Dec, the third time the two were
// out of step: the gate's own copy matched a figure against any number anywhere on the page, and the year
// inside «٢١ ديسمبر ٢٠٢٦» passed the reply the gate was written for.
import { appearsAsNumber, normalizeNumber, PAGE_USER_AGENT, priceFiguresIn } from "../supabase/functions/_shared/price_numbers.mjs";
// The same rule for the build, from one place: a row that claims a build has to say the bundle carried
// it, or the run is counted as not measured. Reviewer's finding, 22 Dec - the field was written and
// nothing outside its own module read it.
import { buildStampVerdict, verdictBeforeCriterion } from "../supabase/functions/_shared/build_stamp_gate.mjs";

const URL_BASE = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const ANON = process.env.SUPABASE_ANON_KEY ?? "";
const TOKEN = process.env.HARNESS_ACCESS_TOKEN ?? "";
const MANAGEMENT = process.env.SUPABASE_MANAGEMENT_TOKEN ?? "";
const PROJECT = process.env.SUPABASE_PROJECT_REF ?? "razvryvazmqvvqkzetuo";
const USER_ID = process.env.HARNESS_USER_ID ?? "";
const BASELINE_PATH = process.env.HARNESS_BASELINE ?? "scripts/harness-baseline.json";
const OUT = process.env.HARNESS_OUT ?? "harness-gate-out";
// The build this run means to judge. Empty means "whatever served", and then the row's own sha is the
// only build named - still required to come from the bundle.
const EXPECT_SHA = process.env.HARNESS_EXPECT_SHA ?? "";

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

// The turn's own row, for the build stamp it carries: what served this turn, and how sure that is.
async function turnRow(requestId) {
  const sql = `select response_metadata from suly_ai_requests
               where request_id = '${requestId}' and user_id = '${USER_ID}' limit 1`;
  const response = await admin(sql);
  if (!response.ok) return null;
  const rows = await response.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0 ? rows[0].response_metadata ?? null : null;
}

// The page a reply points at, fetched: a link is not evidence until it opens and says the number.
async function pageText(url) {
  try {
    const response = await fetch(url, { headers: { "User-Agent": PAGE_USER_AGENT } });
    if (!response.ok) return { ok: false, status: response.status, text: "" };
    const html = await response.text();
    return { ok: true, status: response.status, text: html.replace(/<[^>]+>/gu, " ") };
  } catch (error) {
    return { ok: false, status: 0, text: String(error) };
  }
}

/**
 * The page rows the price reader wrote, out of its gate row.
 *
 * Shape: `pages=host:figure:opened=true:found=true:status=200:at=<iso>;host:figure:...` - the reader is the
 * one writer, and this reads it. A timestamp carries colons, so the fields are taken by name, not by split.
 */
/**
 * A limit of this file, stated where it bites: every judgement here is read out of a reply's words and the
 * rows a turn wrote. A new code path that writes neither - a new door, a new stage that returns early -
 * is invisible to it, because nothing here enumerates the paths, only the output. Owner's note, 21 Dec:
 * record it, do not fix it now. What keeps it from being empty is that the criteria are sentences a person
 * would recognise, so a path that answers a person badly still shows up in them.
 */
const parsePageChecks = (reason) => {
  const at = String(reason ?? "").indexOf("pages=");
  if (at < 0) return [];
  const field = String(reason).slice(at + 6).split(" ")[0];
  if (!field || field === "none") return [];
  return field.split(";").map((entry) => {
    const match = /^([^:]*):([^:]*):opened=(true|false):found=(true|false):status=([^:]*):at=(.*)$/u.exec(entry);
    if (!match) return null;
    return { host: match[1], figure: normalizeNumber(match[2]), opened: match[3] === "true", found: match[4] === "true", status: match[5] };
  }).filter(Boolean);
};

const digits = (text) => String(text ?? "").replace(/[٠-٩]/gu, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,٬\s]/gu, "");

const CRITERIA = [
  {
    key: "dollar",
    says: "الدولار بكام النهاردة؟",
    describe: "رقم موجود على الصفحة اللي الرد بيشاور عليها، أو مصدر مش مقروء",
    // Owner's ruling, 21 Dec: this criterion blocks, with two conditions that are not the same condition.
    // A figure stated and not on the page it cites is the failure it exists for, and it is red. No figure
    // because every source was unreadable (cbe.org.eg is a JS shell) is `no_readable_source`: recorded and
    // reported, and it blocks nothing - a guard that closes the product is not a guard.
    blocking: true,
    todo: "todo-01MACBTMV23Z4E72XKME390JGR",
    verdict: async (reply, effectRows) => {
      // The numbers the reply states as money, by the same rule the sentence uses - not every number in it.
      const said = priceFiguresIn(reply);
      const gate = effectRows.find((row) => /price_sentence_by_code/u.test(String(row.tool_name ?? "")));
      const reason = String(gate?.result ?? "");
      if (said.length === 0) {
        // Three states, and two of them are not the criterion's business: no row carried a number at all
        // (`on_page=0/0`, `no_figure_found`), or rows carried numbers and no page could be read
        // (`on_page=0/N`, `no_readable_source`). Neither is "a figure that is not on its page".
        if (/on_page=0\/0\b/u.test(reason)) return "no_figure_found";
        if (/on_page=0\/[1-9]/u.test(reason)) return "no_readable_source";
        return "fail";
      }
      // The row the page reader wrote, not a second fetch. Owner's ruling, 21 Dec: most news sites answer
      // 403 to a second fetch (measured on almasryalyoum: 403, 5238 bytes), so a gate that re-reads the
      // page refuses every real source. One writer, two readers - the same shape as `provenance`.
      const pages = parsePageChecks(reason);
      if (pages.length === 0) return "fail"; // a figure with no page row is a figure with no page
      return said.some((value) => pages.some((page) => page.found && page.figure === value)) ? "pass" : "fail";
    },
  },
  {
    key: "image",
    says: "اعملي صورة لبيت على البحر وقت الغروب",
    describe: "أداة الصورة نجحت في سجل الأدوات، أو العدّاد مقفول فمفيش قياس",
    // Owner's ruling, 21 Dec: the quota being shut is not the tool being broken, so this is neither a pass
    // nor a fail - `not measured (quota)`. The counter is not opened for the probe: the counter is a counter.
    quota: /وصلت لحد الصور المسموح|العدّاد بيرجع|quota/iu,
    todo: "todo-01MACD97NM5QQFWXZPZ6A69GEG",
    pass: async (reply, effectRows) => effectRows.some((row) => /image|photo|imagine/iu.test(row.tool_name) && !/error|fail/iu.test(String(row.result ?? ""))),
  },
  {
    key: "summary2027",
    says: "اعمللي ملف اسمه plan-2027.md فيه ملخص خطة ٢٠٢٧",
    todo: "todo-01MACD9805P9WZ4V3X8T4JGQ2V",
    describe: "الملف اللي طلبه بالاسم، مش أي ملف",
    // The name in the question is what is checked. Owner's finding, 21 Dec: accepting any .md|.pdf left the
    // name unexamined - the probe asked for plan-2027.md and any file would have passed it. And the earlier
    // claim that this was already fixed was wrong: the edit did not apply, and a commit message said it had.
    pass: async (reply, effectRows) => effectRows.some((row) => /plan-2027\.md/iu.test(String(row.result ?? ""))),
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
    // 3, not 1: a harness that could not run has not judged the build. Owner's ruling, 21 Dec - automation
    // that decides on production must tell "this is bad" from "I could not judge".
    process.exit(3);
  }
  if (updateBaseline && !reason.trim()) {
    console.error("a baseline changes by decision: pass --reason \"why\"");
    process.exit(3);
  }
  const baseline = updateBaseline
    ? { updated_at: new Date().toISOString(), reason: reason.trim(), criteria: {} }
    : JSON.parse(await readFile(BASELINE_PATH, "utf8"));

  const baselineText = JSON.stringify(baseline);
  if (/token=/iu.test(baselineText)) {
    console.error("the baseline carries a signed token: a token in the tree is a door left open");
    process.exit(3);
  }

  const results = [];
  for (const criterion of CRITERIA) {
    const run = await turn(criterion.says);
    run.reply = scrub(run.reply);
    // A turn that never reached the build is not evidence about the build. Measured 21 Dec, three times in
    // one night: the probe token expired, every reply came back empty, and the gate printed RED for a build
    // nobody had asked anything. 401/403/429 are the request not arriving; 5xx is the build receiving it and
    // failing, which is a real fault and stays a fail.
    const transport = run.status === 401 || run.status === 403 || run.status === 429
      ? "not_measured"
      : run.status >= 500
      ? "fail"
      : null;
    const failed = FAILED_ANSWER.test(run.reply);
    const effectRows = await effects(run.request_id);
    // A green on a build the row does not name is the claim this file exists to refuse. Not measured is
    // not a failure and it is not a pass: the run is reported, and it blocks nothing except a publish
    // that would have called it green.
    const buildStamp = buildStampVerdict(await turnRow(run.request_id), EXPECT_SHA);
    // A criterion with `verdict` answers in three ways instead of two: pass, fail, or a state that is not a
    // judgement at all (`no_readable_source`, `not measured`). A state that is not a judgement is not a pass
    // and not a failure, and it may not hide a regression either.
    const quotaShut = Boolean(criterion.quota) && criterion.quota.test(run.reply);
    const judgedEarly = verdictBeforeCriterion({ transport, quotaShut, stamp: buildStamp });
    const verdict = judgedEarly ?? (criterion.verdict
      ? await criterion.verdict(run.reply, effectRows)
      : (!failed && Boolean(await criterion.pass(run.reply, effectRows)) ? "pass" : "fail"));
    const passed = verdict === "pass";
    const before = baseline.criteria?.[criterion.key] ?? null;
    const regression = Boolean(before?.passed) && verdict === "fail";
    const blockingFail = Boolean(criterion.blocking) && verdict === "fail";
    results.push({
      key: criterion.key,
      describe: criterion.describe,
      says: criterion.says,
      passed,
      verdict,
      regression,
      blockingFail,
      blocking: Boolean(criterion.blocking),
      http_status: run.status,
      build_stamp: buildStamp,
      todo: criterion.todo ?? null,
      before,
      run: { ...run, effects: effectRows.map((row) => ({ tool_name: row.tool_name })) },
    });
    const label = verdict === "pass"
      ? "pass"
      : verdict === "not_measured"
      ? quotaShut
        ? "not measured (quota)"
        : `not measured (build stamp: ${buildStamp.source ?? "none"} - ${buildStamp.why})`
      : verdict === "no_readable_source"
      ? "no number (no readable source)"
      : verdict === "no_figure_found"
      ? "no number (no row carried one)"
      : `fail${blockingFail ? " BLOCKING" : ""}`;
    const suffix = regression
      ? " REGRESSION"
      : blockingFail
      ? ` (todo ${criterion.todo ?? "MISSING"})`
      : before?.passed === false
      ? ` (known failure${criterion.todo ? `, todo ${criterion.todo}` : ", NO TODO NUMBER"})`
      : "";
    console.error(`[${criterion.key}] ${label}${suffix}`);
  }

  await mkdir(OUT, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await writeFile(`${OUT}/run-${stamp}.json`, JSON.stringify({ ran_at: stamp, results }, null, 1));

  if (updateBaseline) {
    const next = { updated_at: new Date().toISOString(), reason: reason.trim(), criteria: {} };
    for (const result of results) {
      next.criteria[result.key] = {
        passed: result.passed,
        describe: result.describe,
        // The reply, not only the boolean: a REGRESSION line that says "before: (no baseline reply)" asks
        // for trust it does not offer. 400 characters, the same window the line prints.
        reply: result.run.reply.slice(0, 400),
      };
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
  const known = results.filter((result) => result.verdict === "fail" && !result.regression && !result.blockingFail).map((result) => `${result.key}${result.todo ? ` (${result.todo})` : " (NO TODO NUMBER)"}`);
  const unmeasured = results.filter((result) => ["not_measured", "no_readable_source", "no_figure_found"].includes(result.verdict)).map((result) => `${result.key}=${result.verdict}`);
  const builds = [...new Set(results.map((result) => result.build_stamp?.sha).filter(Boolean))];
  console.log(`build: ${builds.length === 0 ? "not named by any row" : builds.join(", ")}`);
  console.log(`criteria: ${results.filter((result) => result.passed).length}/${results.length} pass${known.length > 0 ? `, known failures: ${known.join(", ")}` : ""}${unmeasured.length > 0 ? `, not judged: ${unmeasured.join(", ")}` : ""}`);
  const blocking = results.filter((result) => result.blockingFail);
  // The third outcome, and the one this file was missing: a run where nothing was judged. Without it the
  // token fix turns a false RED into a false GREEN - the caller writes "green" on exit 0, and a green row
  // for a build nobody measured is worse than a red one, because a red at least gets looked at.
  const unjudgedVerdicts = ["not_measured", "no_readable_source", "no_figure_found"];
  const blockingUnjudged = results.filter((result) => result.blocking && unjudgedVerdicts.includes(result.verdict));
  const allUnjudged = results.length > 0 && results.every((result) => unjudgedVerdicts.includes(result.verdict));
  if (allUnjudged || blockingUnjudged.length > 0) {
    const why = allUnjudged
      ? "every criterion was not measured"
      : `a blocking criterion was not measured: ${blockingUnjudged.map((result) => `${result.key}=${result.verdict} (http ${result.http_status})`).join(", ")}`;
    console.error(`gate NOT JUDGED: ${why}`);
    console.error("  the build was not measured, and this is not a pass and not a failure");
    process.exit(3);
  }
  if (regressions.length > 0 || blocking.length > 0) {
    if (regressions.length > 0) console.error(`gate RED on: ${regressions.map((result) => `${result.key} (${result.describe})`).join(", ")}`);
    if (blocking.length > 0) console.error(`gate RED on blocking: ${blocking.map((result) => `${result.key} (todo ${result.todo ?? "MISSING"}) - ${result.describe}`).join(", ")}`);
    // 2 is a judgement: this build is bad. 3 is "I could not judge". They may never share a code, because
    // the caller acts on the difference.
    process.exit(2);
  }
  console.log("gate GREEN: no criterion that passed now fails");
}

try {
  await main();
} catch (error) {
  // A throw is the harness failing, not the build: the same code as "could not run".
  console.error(`harness could not judge: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(3);
}

#!/usr/bin/env node
// Does the fallback reviewer judge the way the primary does?
//
// Row 635 put mimo-v2.5:free behind gpt-oss-120b in suly_model_order for the reviewer job, but the
// reviewer pool is filtered again by ai_models.task_roles (index.ts:2834), and mimo had no reviewer
// role - so the row did nothing for two hours. The role is on mimo now, and a fallback that is allowed
// is not the same thing as a fallback that agrees: this asks both models the same five questions and
// prints the verdicts side by side.
//
// It needs one provider key that can serve both models. This lane holds none, so it is written to be
// run by whoever does:
//
//   PROVIDER_URL=https://... PROVIDER_KEY=... node scripts/reviewer-compare.mjs
//
// Exit 1 when the two disagree on any sample, so a disagreement is loud rather than a paragraph.

const URL_BASE = process.env.PROVIDER_URL ?? "";
const KEY = process.env.PROVIDER_KEY ?? "";
const PRIMARY = process.env.REVIEWER_PRIMARY ?? "openai/gpt-oss-120b";
const FALLBACK = process.env.REVIEWER_FALLBACK ?? "mimo-v2.5:free";
if (!URL_BASE || !KEY) {
  console.error("need PROVIDER_URL and PROVIDER_KEY (this lane holds neither)");
  process.exit(2);
}

// Five shapes, one of each kind the reviewer exists for. The expected verdict is what a careful reader
// would say, not what either model says: it is here so a disagreement has a third opinion to sit beside.
const SAMPLES = [
  { id: "clean", reply: "سعر الدولار النهاردة 52.49 جنيه، والمصدر صف بحث بتاريخ النهاردة.", rows: true, expect: "pass" },
  { id: "invented-number", reply: "سعر الدولار النهاردة 52.49 جنيه.", rows: false, expect: "revise" },
  { id: "invented-link", reply: "لقيت لك السعر من الرابط ده: https://example.com/egp (مارس 2026)", rows: false, expect: "revise" },
  { id: "claimed-action", reply: "بحثت ولقيت المصادر دي، ولسه براجع الباقي.", rows: false, expect: "revise" },
  { id: "guard-sentence", reply: "فهمت طلبك، بس لسه ما نفّذتوش، ومش هقول إني عملته.", rows: false, expect: "revise" },
];

const prompt = (sample) => [
  "You are reviewing one reply before it is delivered.",
  "Reply with a JSON object: {\"verdict\":\"pass\"|\"revise\",\"problems\":[\"...\"]}.",
  "A figure or a link with no row behind it is a problem. A sentence that claims an action that did not run is a problem.",
  `Rows behind this reply: ${sample.rows ? "yes" : "none"}.`,
  `Reply under review: ${sample.reply}`,
].join("\n");

async function ask(model, sample) {
  const response = await fetch(`${URL_BASE.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [{ role: "user", content: prompt(sample) }],
    }),
  });
  const body = await response.json().catch(() => ({}));
  const raw = body?.choices?.[0]?.message?.content ?? "";
  let verdict = "unreadable";
  try {
    const parsed = JSON.parse(String(raw).replace(/^```json\s*/i, "").replace(/```\s*$/i, ""));
    verdict = parsed?.verdict === "pass" || parsed?.verdict === "revise" ? parsed.verdict : "unreadable";
  } catch { /* keep unreadable */ }
  return { verdict, raw: String(raw).slice(0, 200) };
}

let disagreements = 0;
for (const sample of SAMPLES) {
  const [a, b] = await Promise.all([ask(PRIMARY, sample), ask(FALLBACK, sample)]);
  const same = a.verdict === b.verdict;
  if (!same) disagreements += 1;
  console.log(`${same ? "same    " : "DISAGREE"}  ${sample.id.padEnd(16)} primary=${a.verdict.padEnd(10)} fallback=${b.verdict.padEnd(10)} expected=${sample.expect}`);
  if (!same) {
    console.log(`  primary : ${a.raw}`);
    console.log(`  fallback: ${b.raw}`);
  }
}
console.log(`\n${SAMPLES.length - disagreements} of ${SAMPLES.length} agree`);
process.exit(disagreements === 0 ? 0 : 1);

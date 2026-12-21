#!/usr/bin/env node
// Does anything notice when the direct path stops answering?
//
// Measured 21 Dec: forty `no_key` declines on 17 Dec and eight to fourteen a day after, written to
// `suly_message_model_log` and read by nothing - no select in any code, no view, no script, no
// scheduled workflow. It was found four days late by someone looking at the table for another reason.
//
// This is one check, not a dashboard and not a report: it asks the table two questions and exits
// non-zero when either answer is bad. The rule itself lives in decline-verdict.mjs, so a planted case
// calls the same function production calls.
//
// Exit codes, the same three the harness uses, because a caller has to be able to tell them apart:
//   0  green: nothing to say
//   2  red, and the report went out
//   3  could not judge: the query failed, or it was never asked. NOT a pass.
//   4  red, and the report did NOT go out. The loudest state there is: the check found the thing and
//      the telling failed, which is exactly the silence this file exists to end.
//
// `DECLINES_QUERY_URL` exists for the tests, which answer the question with a local server. It moves
// where the question is asked, never whether it is asked: an override that does not answer makes this
// exit 3, so it cannot produce a green.

import { declineContextText, declineReasonText, declineVerdict } from "./decline-verdict.mjs";

// The query asks in two windows on purpose: the last hour decides (a burst is an hour), the last
// seven days are carried along to explain (the worst day in the data sits outside four). Neither is a
// typo - see the note in decline-verdict.mjs before changing one of them.
const QUERY = `
select
  (select coalesce(json_agg(row_to_json(t) order by t.n desc), '[]'::json) from (
     select error_code as branch, count(*)::int as n
       from public.suly_message_model_log
      where route = 'direct_path'
        and attempt_status = 'declined'
        and created_at > now() - interval '1 hour'
      group by 1
   ) t) as branches,
  (select count(*)::int from public.suly_message_model_log
      where route = 'direct_path' and created_at > now() - interval '24 hours') as direct_path_24h,
  (select count(*)::int from public.suly_message_model_log
      where created_at > now() - interval '24 hours') as all_24h,
  (select coalesce(json_agg(row_to_json(t) order by t.n desc), '[]'::json) from (
     select error_code as branch, count(*)::int as n
       from public.suly_message_model_log
      where route = 'direct_path' and attempt_status = 'declined'
        and created_at > now() - interval '7 days'
      group by 1
   ) t) as branches_7d,
  (select coalesce(max(n), 0)::int from (
     select date_trunc('hour', created_at) as hour, count(*)::int as n
       from public.suly_message_model_log
      where route = 'direct_path' and attempt_status = 'declined'
        and created_at > now() - interval '7 days'
      group by 1
   ) t) as worst_hour_7d
`.trim();

const projectRef = String(process.env.SUPABASE_PROJECT_REF ?? "").trim();
const managementToken = String(process.env.SUPABASE_MANAGEMENT_TOKEN ?? "").trim();
const queryUrl =
  String(process.env.DECLINES_QUERY_URL ?? "").trim() ||
  (projectRef ? `https://api.supabase.com/v1/projects/${projectRef}/database/query` : "");

function couldNotJudge(why) {
  console.error(`check-declines: could not judge: ${why}`);
  console.error("check-declines: this is not a pass. Nothing was measured.");
  process.exit(3);
}

/** A DSN, or null. A token is not a DSN and a DSN is not a token; a reporter that accepts either is a reporter that silently never sends. */
function parseDsn(raw) {
  const text = String(raw ?? "").trim();
  const match = /^(https?):\/\/([^@\s]+)@([^/\s]+)\/(\d+)$/u.exec(text);
  if (!match) return null;
  const [, scheme, publicKey, host, projectId] = match;
  // https, except for a loopback host: the test answers from 127.0.0.1, and a rule that cannot be
  // tested is a rule nobody has seen work.
  const loopback = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/u.test(host);
  if (scheme !== "https" && !loopback) return null;
  return { scheme, publicKey, host, projectId };
}

/** The event carries the counts and the branch names. Never a message, a user id, or a token. */
async function reportToSentry(dsn, reasons, counts) {
  const eventId = crypto.randomUUID().replace(/-/gu, "");
  const envelope = [
    JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: "event" }),
    JSON.stringify({
      event_id: eventId,
      level: "error",
      message: "the direct path is declining or silent",
      fingerprint: ["suly", "direct-path-declines"],
      tags: { check: "check-declines", arms: reasons.map((reason) => reason.arm).join(",") },
      extra: { reasons: declineReasonText(reasons), counts },
      platform: "javascript",
    }),
  ].join("\n");
  const response = await fetch(`${dsn.scheme}://${dsn.host}/api/${dsn.projectId}/envelope/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=suly-check-declines/1`,
    },
    body: envelope,
  });
  return response.ok;
}

async function main() {
  if (!queryUrl) couldNotJudge("SUPABASE_PROJECT_REF is not set, so there is no table to ask");
  if (!managementToken) couldNotJudge("SUPABASE_MANAGEMENT_TOKEN is not set, so the question cannot be asked");

  let rows;
  try {
    const response = await fetch(queryUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${managementToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY }),
    });
    if (!response.ok) couldNotJudge(`the query answered ${response.status}`);
    rows = await response.json();
  } catch (error) {
    couldNotJudge(`the query did not answer: ${error instanceof Error ? error.message : String(error)}`);
  }

  const counts = Array.isArray(rows) ? rows[0] : rows;
  if (!counts || typeof counts !== "object") couldNotJudge("the query answered with no row to read");

  const verdict = declineVerdict(counts);
  if (!verdict.red) {
    console.log(`check-declines: green (${counts.direct_path_24h ?? "?"} direct-path rows in 24h, ${counts.all_24h ?? "?"} in all)`);
    return;
  }

  const reason = declineReasonText(verdict.reasons);
  const context = declineContextText(counts);
  console.error(`check-declines: RED - ${reason}`);
  if (context) console.error(`check-declines: ${context}`);
  const dsn = parseDsn(process.env.SENTRY_DSN);
  if (!dsn) {
    console.error("check-declines: and the report did not go out: SENTRY_DSN is missing or is not a DSN.");
    console.error("check-declines: a red nobody hears is the same silence this check was written to end.");
    process.exit(4);
  }
  const sent = await reportToSentry(dsn, verdict.reasons, counts).catch(() => false);
  if (!sent) {
    console.error("check-declines: and the report did not go out: Sentry refused it.");
    process.exit(4);
  }
  console.error("check-declines: reported to Sentry.");
  process.exit(2);
}

await main();

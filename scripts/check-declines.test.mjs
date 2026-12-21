// Two arms, and each one has to be seen red. A check that has only been seen green is not a guard.
//
// The script is spawned, not imported: the thing that runs in the cron is the thing under test. The
// table is answered by a local server, so no case depends on production and no case needs a token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "check-declines.mjs");

/** A server that answers the query with `counts`, records envelopes, and can refuse the query. */
function table(counts, { refuseQuery = false } = {}) {
  const envelopes = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.url === "/query") {
        if (refuseQuery) {
          response.writeHead(500).end("no");
          return;
        }
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify([counts]));
        return;
      }
      envelopes.push({ url: request.url, body });
      response.writeHead(200).end("{}");
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, envelopes, close: () => server.close() });
    });
  });
}

function run({ queryUrl, sentryDsn = "", token = "t" }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: {
        ...process.env,
        SUPABASE_PROJECT_REF: "test",
        SUPABASE_MANAGEMENT_TOKEN: token,
        DECLINES_QUERY_URL: queryUrl,
        SENTRY_DSN: sentryDsn,
      },
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });
}

test("a quiet hour is green: rows on the path, no decline in it", async () => {
  const fake = await table({ branches: [], branches_7d: [], worst_hour_7d: 0, direct_path_24h: 12, all_24h: 140 });
  const { code, out } = await run({ queryUrl: `${fake.url}/query` });
  fake.close();
  assert.equal(code, 0, out);
  assert.match(out, /green/u, out);
});

test("an idle system is green too: no rows at all is not a silent path", async () => {
  const fake = await table({ branches: [], branches_7d: [], worst_hour_7d: 0, direct_path_24h: 0, all_24h: 0 });
  const { code, out } = await run({ queryUrl: `${fake.url}/query` });
  fake.close();
  assert.equal(code, 0, out);
});

test("arm one, volume: the threshold is zero, so one decline in the hour is red", async () => {
  const fake = await table({ branches: [{ branch: "no_key", n: 1 }], branches_7d: [{ branch: "no_key", n: 1 }], worst_hour_7d: 1, direct_path_24h: 1, all_24h: 140 });
  const { code, out } = await run({ queryUrl: `${fake.url}/query` });
  fake.close();
  assert.equal(code, 4, out);
  assert.match(out, /declined no_key 1 times in the last hour/u, out);
});

test("arm one, volume: the burst the data showed, forty in an hour", async () => {
  const fake = await table({ branches: [{ branch: "no_key", n: 40 }], branches_7d: [{ branch: "no_key", n: 71 }], worst_hour_7d: 40, direct_path_24h: 40, all_24h: 140 });
  const { code, out } = await run({ queryUrl: `${fake.url}/query` });
  fake.close();
  // 4, not 2: the arms fired and there was no DSN to tell anyone with. A red nobody hears is the
  // silence this file exists to end, so it is its own exit code and never a green.
  assert.equal(code, 4, out);
  assert.match(out, /declined no_key 40 times/u, out);
  assert.match(out, /did not go out/u, out);
});

test("arm two, liveness: no direct-path rows in a day while other rows were written is red", async () => {
  const fake = await table({ branches: [], branches_7d: [{ branch: "no_key", n: 71 }], worst_hour_7d: 40, direct_path_24h: 0, all_24h: 140 });
  const { code, out } = await run({ queryUrl: `${fake.url}/query` });
  fake.close();
  assert.equal(code, 4, out);
  assert.match(out, /wrote no rows in 24 hours while 140 other rows were written/u, out);
});

test("red and reported is 2, and the event carries the counts and no message", async () => {
  const fake = await table({ branches: [{ branch: "no_key_in_lane", n: 9 }], branches_7d: [{ branch: "no_key_in_lane", n: 9 }], worst_hour_7d: 9, direct_path_24h: 9, all_24h: 200 });
  const { code, out } = await run({
    queryUrl: `${fake.url}/query`,
    sentryDsn: `http://public@127.0.0.1:${new URL(fake.url).port}/4242`,
  });
  const sent = fake.envelopes;
  fake.close();
  assert.equal(code, 2, out);
  assert.match(out, /reported to Sentry/u, out);
  assert.equal(sent.length, 1, "the envelope did not reach the tracker");
  assert.match(sent[0].url, /\/api\/4242\/envelope\//u, sent[0].url);
  assert.match(sent[0].body, /no_key_in_lane/u, sent[0].body);
  assert.match(out, /seven days: no_key_in_lane 9; worst hour in the week: 9/u, out);
});

test("a query that does not answer is 3: could not judge is not a pass", async () => {
  const fake = await table({ branches: [], direct_path_24h: 0, all_24h: 0 }, { refuseQuery: true });
  const { code, out } = await run({ queryUrl: `${fake.url}/query` });
  fake.close();
  assert.equal(code, 3, out);
  assert.match(out, /could not judge/u, out);
  assert.match(out, /not a pass/u, out);
});

test("a missing token is 3, not green", async () => {
  const { code, out } = await run({ queryUrl: "http://127.0.0.1:1/query", token: "" });
  assert.equal(code, 3, out);
  assert.match(out, /SUPABASE_MANAGEMENT_TOKEN is not set/u, out);
});

test("the test override cannot produce a green: an unreachable URL is 3", async () => {
  const { code, out } = await run({ queryUrl: "http://127.0.0.1:1/query" });
  assert.equal(code, 3, out);
  assert.match(out, /did not answer/u, out);
});

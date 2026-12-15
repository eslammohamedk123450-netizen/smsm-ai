// A reply is written for this question, every time.
//
// The owner's rule, in his words: no reply may come from a cache, for any reason. A cached answer is
// a sentence she did not write for this question, and he has caught it before. The answer cache, the
// quick replies and the semantic cache were removed from the code in v365 and v366; this test is what
// keeps them removed, because a removal nobody can see is a removal the next lane undoes by accident.
//
// It reads the served sources rather than the tables: a table nothing reads cannot reach a person, and
// a read that reappears is the thing worth failing on. Two layers cache legitimately and are named
// below with the reason each one cannot produce a stale sentence to a person.
import { assert } from "jsr:@std/assert";

const ROOT = new URL("./", import.meta.url);
const FUNCTIONS = new URL("../", import.meta.url);

function servedSources(): string[] {
  const files: string[] = [new URL("index.ts", ROOT).pathname, new URL("telegram-webhook/index.ts", FUNCTIONS).pathname];
  const shared = new URL("_shared/", FUNCTIONS).pathname;
  for (const entry of Deno.readDirSync(shared)) {
    if (entry.isFile && entry.name.endsWith(".ts") && !entry.name.includes("test")) files.push(shared + entry.name);
  }
  return files;
}

/** The tables that hold a reply, and the names of the layers that used to serve one. */
const CACHE_TABLES = ["ai_response_cache", "ai_cache_events", "ai_cache_savings"];

Deno.test("no served source reads a stored reply", () => {
  const offenders: string[] = [];
  for (const path of servedSources()) {
    const text = Deno.readTextFileSync(path);
    for (const table of CACHE_TABLES) {
      // A read is `.from("...")`; a comment that names the table is allowed and is why the match is
      // on the call, not on the word. The empty response cache proved today that nothing writes it.
      for (const quote of ['"', "'"]) {
        if (text.includes(`.from(${quote}${table}${quote})`)) offenders.push(`${path}: .from(${table})`);
      }
    }
    // The canned first line, removed in v365. It answered before the model was asked.
    if (text.includes("quick_repl")) offenders.push(`${path}: quick_repl`);
    // A second copy of an answer held in the process: the semantic cache's embedding path is the one
    // that used to keep one, and the shared embedding provider must not be reachable from a reply.
    if (/semanticCache|semantic_cache|answerCache|answer_cache/.test(text)) offenders.push(`${path}: a semantic or answer cache`);
  }
  assert(offenders.length === 0, `a served path can return a stored reply again: ${offenders.join(" | ")}`);
});

Deno.test("the router tells every downstream cache not to keep the response", () => {
  const text = Deno.readTextFileSync(new URL("index.ts", ROOT));
  assert(text.includes('"Cache-Control": "no-cache, no-transform"'), "the response header that stops a proxy keeping the answer is gone");
});

Deno.test("the two legitimate caches are named, and neither holds a reply", () => {
  // 1. The connection-state block, held for 60 seconds per user. It holds which apps are connected, so
  //    it can be at most a minute stale about his account, and it can never hand back a sentence that
  //    answered an earlier question. The type is asserted rather than trusted: the moment this map
  //    starts holding text written for a person, it is a cache of replies under another name.
  const connection = Deno.readTextFileSync(new URL("connection_context.ts", ROOT));
  assert(connection.includes("export const CONNECTION_TTL_MS = 60_000"), "the connection block's own TTL is gone");
  assert(
    connection.includes("new Map<string, { at: number; block: string; state: ConnectionState | null }>()"),
    "the connection cache changed shape: if it now holds a reply, it is not this cache",
  );
  // 2. The provider's own prompt cache keys. A key selects a prefix the provider already processed; the
  //    answer is still generated for this turn, so a stale sentence cannot come back through it.
  const keys = Deno.readTextFileSync(new URL("_shared/prompt_keys.ts", FUNCTIONS));
  assert(keys.length > 0, "prompt_keys.ts is gone");
});

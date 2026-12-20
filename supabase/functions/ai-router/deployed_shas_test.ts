// What the gate reads as "deployed", built from the log rows the deploy lane actually saw on 17 Dec.
//
// The first version of this script asked the database for the newest row per slug with `order by
// version desc`. Seventy rows carry a NULL version, Postgres sorts NULL first descending, and three
// functions came back pointing at f21102a9 - a commit they are not running. The gate that exists to
// stop a green on the wrong thing would have gone green on the wrong thing. So the winner is picked
// here, in code that can be run without a database, and a NULL version never wins.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/deployed-shas.sh`;

function run(args: string[], cwd: string, env?: Record<string, string>): { code: number; out: string; err: string } {
  const result = new Deno.Command("bash", { args: [SCRIPT, ...args], cwd, env, stdout: "piped", stderr: "piped" }).outputSync();
  const dec = new TextDecoder();
  return { code: result.code, out: dec.decode(result.stdout), err: dec.decode(result.stderr) };
}

/** A tree with the three functions the log names, and the rows the lane measured. */
function fixture(rows: unknown[]): { dir: string; json: string } {
  const dir = Deno.makeTempDirSync({ prefix: "deployed-shas-" });
  for (const fn of ["ai-router", "telegram-webhook", "site-chat"]) {
    Deno.mkdirSync(`${dir}/supabase/functions/${fn}`, { recursive: true });
    Deno.writeTextFileSync(`${dir}/supabase/functions/${fn}/index.ts`, "// fixture\n");
  }
  const json = `${dir}/rows.json`;
  Deno.writeTextFileSync(json, JSON.stringify(rows));
  return { dir, json };
}

const ROWS = [
  // The rows that broke it: a NULL version, dated later than the real deploy of the same slug.
  { slug: "ai-router", sha: "f21102a9aaaa", version: null, deployed_at: "2026-12-15T22:30:00Z" },
  { slug: "ai-router", sha: "fd490d74bbbb", version: 562, deployed_at: "2026-12-17T15:00:00Z" },
  { slug: "telegram-webhook", sha: "f21102a9aaaa", version: null, deployed_at: "2026-12-15T22:30:00Z" },
  { slug: "telegram-webhook", sha: "4e7fd3b5cccc", version: 199, deployed_at: "2026-12-17T16:30:00Z" },
  { slug: "site-chat", sha: "f21102a9aaaa", version: null, deployed_at: "2026-12-15T22:30:00Z" },
  { slug: "site-chat", sha: "175e6cb1dddd", version: 86, deployed_at: "2026-12-17T15:34:00Z" },
  // Not functions: a lane, a composite slug, and a function deleted from the tree.
  { slug: "data:seed", sha: "03aa0954eeee", version: 9, deployed_at: "2026-12-17T10:00:00Z" },
  { slug: "ai-router+telegram-webhook", sha: "9ba34346ffff", version: 57, deployed_at: "2026-12-17T12:00:00Z" },
  { slug: "bench-tools", sha: "e1e8df530000", version: 10, deployed_at: "2026-12-17T11:00:00Z" },
];

Deno.test("the newest deploy wins, whatever its version says", () => {
  const { dir, json } = fixture(ROWS);
  const result = run([`--from-json=${json}`, "--print"], dir);
  if (result.code !== 0) throw new Error(`the script refused the lane's own rows: ${result.err}`);
  const lines = result.out.split("\n").filter((line) => line && !line.startsWith("#"));
  const byFn = new Map(lines.map((line) => [line.split(" ")[1], line.split(" ")[0]]));
  if (byFn.get("ai-router") !== "fd490d74bbbb") throw new Error(`ai-router points at ${byFn.get("ai-router")}, not fd490d74`);
  if (byFn.get("telegram-webhook") !== "4e7fd3b5cccc") throw new Error(`telegram-webhook points at ${byFn.get("telegram-webhook")}, not 4e7fd3b5`);
  if (byFn.get("site-chat") !== "175e6cb1dddd") throw new Error(`site-chat points at ${byFn.get("site-chat")}, not 175e6cb1`);
  if (lines.some((line) => line.startsWith("f21102a9aaaa"))) throw new Error("an older row won on its version alone");
});

Deno.test("a slug the tree does not have is left out, and said out loud", () => {
  const { dir, json } = fixture(ROWS);
  const result = run([`--from-json=${json}`, "--print"], dir);
  const lines = result.out.split("\n").filter((line) => line && !line.startsWith("#"));
  for (const notAFunction of ["data:seed", "ai-router+telegram-webhook", "bench-tools"]) {
    if (lines.some((line) => line.endsWith(notAFunction))) throw new Error(`${notAFunction} was written as a live function`);
    if (!result.err.includes(notAFunction)) throw new Error(`${notAFunction} was dropped without saying so`);
  }
  if (lines.length !== 3) throw new Error(`expected three functions, got ${lines.length}: ${result.out}`);
});

Deno.test("an empty answer refuses instead of writing an empty file", () => {
  const { dir, json } = fixture([]);
  const result = run([`--from-json=${json}`], dir);
  if (result.code === 0) throw new Error("an empty log was accepted as the deployed state");
  if (!result.err.includes("answered nothing")) throw new Error(`the refusal does not say why: ${result.err}`);
});

Deno.test("without a token it refuses rather than comparing against nothing", () => {
  const { dir } = fixture([]);
  // The gate now reads what is deployed from the log before step 1 compares against it, so the suite runs
  // with a token exported - and this case inherited it, which made the test pass or fail on the caller's
  // environment instead of on the script. The token is removed for this one call so the case is the case:
  // no token, no file, and the refusal says why.
  // Deno.Command's env is merged with the parent's, so deleting a key from a copy does not remove it: the
  // two names are set empty here, which the script reads as "no token" the same way an unset one reads.
  const env = { ...Deno.env.toObject(), SUPABASE_ACCESS_TOKEN: "", SUPABASE_ACCESS_TOKEN_FILE: "" };
  const result = run([], dir, env);
  if (result.code === 0) throw new Error("the script wrote a file with no way to know what is deployed");
  if (!result.err.includes("no SUPABASE_ACCESS_TOKEN")) throw new Error(result.err);
});

Deno.test("a rollback row with no version is still the newest deploy, and its defect is reported", () => {
  // 17 Dec: the rollback of ai-router wrote its row without a version. "A NULL version never wins"
  // then answered the pre-rollback commit - the same wrong answer, from the opposite rule.
  const { dir, json } = fixture([
    { slug: "ai-router", sha: "4e7fd3b5cccc", version: 561, deployed_at: "2026-12-17T15:48:00Z" },
    { slug: "ai-router", sha: "fd490d74bbbb", version: null, deployed_at: "2026-12-17T18:20:00Z" },
  ]);
  const result = run([`--from-json=${json}`, "--print"], dir);
  if (result.code !== 0) throw new Error(result.err);
  const line = result.out.split("\n").find((entry) => entry.endsWith(" ai-router"));
  if (!line?.startsWith("fd490d74bbbb")) throw new Error(`the rollback was ignored: ${line}`);
  if (!result.err.includes("no version")) throw new Error(`the incomplete row was not reported: ${result.err}`);
});

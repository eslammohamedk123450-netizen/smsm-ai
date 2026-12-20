// The gate's rollback allowance rests on one question: which commits were ever live for this function,
// and as what tree. It is answered from deploy_log, with the same equivalence file step 1 uses for a
// recorded sha that exists in no clone.
//
// Tested from a JSON file so the answer is measured without a database: a sha that is in the repo is
// resolved to its own tree, an absent sha is resolved to the tree the equivalence line records, a row
// with a NULL version is not a point anybody can name, and a function the log does not record is a
// refusal - an empty list would read as "nothing was ever live", which is the opposite of the truth.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/rollback_points.sh`;

function git(cwd: string, ...args: string[]): { code: number; out: string } {
  const result = new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

function points(repo: string, slug: string, rows: unknown[]): { code: number; out: string } {
  const file = `${repo}/rows.json`;
  Deno.writeTextFileSync(file, JSON.stringify(rows));
  const result = new Deno.Command("bash", {
    args: [SCRIPT, "--slug", slug, "--repo", repo, "--from-json", file],
    cwd: repo,
    stdout: "piped",
    stderr: "piped",
  }).outputSync();
  const out = new TextDecoder().decode(result.stdout).trim();
  return { code: result.code, out };
}

function fixture(): { dir: string; head: string; headTree: string } {
  const dir = Deno.makeTempDirSync({ prefix: "rollback-points-" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  Deno.writeTextFileSync(`${dir}/a.txt`, "A\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "A");
  Deno.mkdirSync(`${dir}/scripts`, { recursive: true });
  Deno.writeTextFileSync(
    `${dir}/scripts/deploy-equivalents.txt`,
    "# <recorded-sha> <equivalent-sha> [tree=<sha>] <note>\n" +
      "1be9eaf0 fb37e0b5 tree=457078e0 the recorded sha exists in no clone; 457078e0 is the tree measured\n",
  );
  return { dir, head: git(dir, "rev-parse", "HEAD").out, headTree: git(dir, "rev-parse", "HEAD^{tree}").out };
}

Deno.test("a recorded sha in the repo is resolved to its own tree", () => {
  const f = fixture();
  const r = points(f.dir, "ai-router", [{ slug: "ai-router", sha: f.head, version: 606 }]);
  if (r.code !== 0) throw new Error(`expected a point, got ${r.code}:\n${r.out}`);
  if (!r.out.includes(f.headTree)) throw new Error(`the tree is not in the output:\n${r.out}`);
});

Deno.test("a recorded sha in no clone is resolved through the verified equivalent tree", () => {
  const f = fixture();
  const r = points(f.dir, "telegram-webhook", [{ slug: "telegram-webhook", sha: "1be9eaf0", version: 200 }]);
  if (r.code !== 0) throw new Error(`expected a point, got ${r.code}:\n${r.out}`);
  if (!r.out.includes("457078e0")) throw new Error(`the measured tree is not used:\n${r.out}`);
});

Deno.test("a row with a NULL version is not a point", () => {
  const f = fixture();
  const r = points(f.dir, "ai-router", [{ slug: "ai-router", sha: f.head, version: null }]);
  if (r.code === 0) throw new Error(`expected a refusal, got:\n${r.out}`);
});

Deno.test("a function the log does not record is refused, not answered with an empty list", () => {
  const f = fixture();
  const r = points(f.dir, "ai-router", [{ slug: "site-chat", sha: f.head, version: 87 }]);
  if (r.code === 0) throw new Error(`expected a refusal, got:\n${r.out}`);
});

Deno.test("a recorded sha with no equivalent and no tree is not a comparable point", () => {
  const f = fixture();
  const r = points(f.dir, "telegram-webhook", [{ slug: "telegram-webhook", sha: "ffffffff", version: 12 }]);
  if (r.code === 0) throw new Error(`expected a refusal, got:\n${r.out}`);
});

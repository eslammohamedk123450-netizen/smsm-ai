// The gate's carry step, tested on a fixture repository.
//
// On 17 Dec a three-commit branch was rebased with two of them and the gate stayed green: the missing
// commit carried the change and the test that proved it. A rebase that drops a commit looks exactly
// like one that worked - same files, same green suite - so the only way to hold the guard to it is to
// build the repository where it happens and watch it refuse.
//
// The first version counted two lists of subjects from a base, and the parent caught it failing on a
// real publish: with the base at the live tip, the eight new commits counted as "out" and the gate was
// red on an ordinary day. The second version answers the question the check is actually asking - is
// the branch's tip an ancestor of the tree - so a normal publish is green, a dropped commit is red,
// and an empty range says it compared nothing instead of claiming a pass.
//
// The unreadable-ref cases are here for the same reason: a guard that reads a typo as "nothing was
// carried, nothing is missing" prints green on the case it exists to catch.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/lane_carry.sh`;

function git(cwd: string, ...args: string[]): { code: number; out: string } {
  const result = new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

function commit(dir: string, file: string, subject: string): string {
  Deno.writeTextFileSync(`${dir}/${file}`, `${subject}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", subject);
  return git(dir, "rev-parse", "HEAD").out;
}

function carry(repo: string, branch: string, tree: string, live = "live"): { code: number; out: string } {
  const result = new Deno.Command("sh", {
    args: [SCRIPT, "--branch", branch, "--tree", tree, "--live", live],
    cwd: repo,
    stdout: "piped",
    stderr: "piped",
  }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

type Fixture = { dir: string; live: string; branch: string; tree: string; dropped: string };

/** A repo with a live tip, a two-commit branch on top of it, the branch as the tree, and a tree that
 *  lost the second commit. */
function fixture(): Fixture {
  const dir = Deno.makeTempDirSync({ prefix: "lane-carry-" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  commit(dir, "a.txt", "A");
  const live = commit(dir, "b.txt", "B is the live tip");
  git(dir, "branch", "live", live);
  git(dir, "checkout", "-q", "-b", "work", live);
  commit(dir, "d.txt", "D carries the change");
  const branch = commit(dir, "e.txt", "E carries the test");
  // A tree that lost E: the rebase that dropped a commit.
  git(dir, "checkout", "-q", "-b", "lost", live);
  const dropped = commit(dir, "d.txt", "D carries the change");
  return { dir, live, branch, tree: branch, dropped };
}

function expect(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

Deno.test("a normal publish - the branch tip is the tree - is green and says how many it carried", () => {
  const f = fixture();
  const r = carry(f.dir, "work", f.tree);
  expect(r.code === 0, `expected exit 0 on an ordinary publish, got ${r.code}: ${r.out}`);
  expect(r.out.includes("carried=2"), `expected carried=2: ${r.out}`);
  expect(r.out.includes("GREEN - the tree carries all 2"), `expected the green with its count: ${r.out}`);
});

Deno.test("a tree that lost a commit the branch carries is red, and names the commit", () => {
  const f = fixture();
  const r = carry(f.dir, "work", f.dropped);
  expect(r.code === 1, `expected exit 1, got ${r.code}: ${r.out}`);
  expect(r.out.includes("dropped: E carries the test"), `expected E named as dropped: ${r.out}`);
});

Deno.test("a branch with nothing beyond the live tip says it compared nothing", () => {
  const f = fixture();
  const r = carry(f.dir, "live", f.live);
  expect(r.code === 0, `expected exit 0, got ${r.code}: ${r.out}`);
  expect(r.out.includes("nothing to compare"), `expected the honest line: ${r.out}`);
  expect(!r.out.includes("GREEN"), `a comparison it did not make must not say GREEN: ${r.out}`);
});

Deno.test("an unreadable branch is red, not an empty comparison", () => {
  const f = fixture();
  const r = carry(f.dir, "no-such-branch", f.tree);
  expect(r.code === 1, `expected exit 1 on an unreadable ref, got ${r.code}: ${r.out}`);
  expect(r.out.includes("cannot read ref: no-such-branch"), `expected the ref named: ${r.out}`);
});

Deno.test("an unreadable tree is red, not an empty comparison", () => {
  const f = fixture();
  const r = carry(f.dir, "work", "deadbeef");
  expect(r.code === 1, `expected exit 1 on an unreadable tree, got ${r.code}: ${r.out}`);
  expect(r.out.includes("cannot read ref: deadbeef"), `expected the ref named: ${r.out}`);
});

Deno.test("an unreadable live tip is red, not a carried=0 green", () => {
  const f = fixture();
  const r = carry(f.dir, "work", f.tree, "no-such-live");
  expect(r.code === 1, `expected exit 1 on an unreadable live ref, got ${r.code}: ${r.out}`);
  expect(r.out.includes("cannot read ref: no-such-live"), `expected the ref named: ${r.out}`);
});

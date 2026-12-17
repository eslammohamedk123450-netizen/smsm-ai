// The gate's carry step, tested on a fixture repository.
//
// On 17 Dec a three-commit branch was rebased with two of them and the gate stayed green: the missing
// commit carried the change and the test that proved it. A rebase that drops a commit looks exactly
// like one that worked - same files, same green suite - so the only way to hold the guard to it is to
// build the repository where it happens and watch it refuse.
//
// The unreadable-ref cases are here for the same reason: an empty list is equal to an empty list, and
// a guard that reads a typo as "nothing was carried, nothing is missing" prints green on the case it
// exists to catch.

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

function carry(repo: string, base: string, from: string, onto: string): { code: number; out: string } {
  const result = new Deno.Command("sh", {
    args: [SCRIPT, "--base", base, "--from", from, "--onto", onto],
    cwd: repo,
    stdout: "piped",
    stderr: "piped",
  }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

type Fixture = { dir: string; base: string; branch: string; all: string; one: string; swapped: string };

/** A repo with a two-commit branch, a tree carrying both, a tree carrying one, and a tree carrying
 *  one of them plus a different commit. */
function fixture(): Fixture {
  const dir = Deno.makeTempDirSync({ prefix: "lane-carry-" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  const base = commit(dir, "a.txt", "A");
  git(dir, "checkout", "-q", "-b", "work", base);
  commit(dir, "d.txt", "D carries the change");
  const branch = commit(dir, "e.txt", "E carries the test");
  // The rebased tree: same two commits, new shas.
  git(dir, "checkout", "-q", "-b", "rebased", base);
  // A real rebase rewrites the tree under the commit, which is why the shas differ and the subjects do not.
  Deno.writeTextFileSync(`${dir}/rebase-note.txt`, "replayed on the new base\n");
  git(dir, "add", "-A");
  commit(dir, "d.txt", "D carries the change");
  const all = commit(dir, "e.txt", "E carries the test");
  // The tree that lost E.
  git(dir, "checkout", "-q", "-b", "lost", base);
  const one = commit(dir, "d.txt", "D carries the change");
  // The tree that kept the count and swapped a commit.
  git(dir, "checkout", "-q", "-b", "swapped", base);
  commit(dir, "d.txt", "D carries the change");
  const swapped = commit(dir, "f.txt", "F is something else");
  return { dir, base, branch, all, one, swapped };
}

function expect(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

Deno.test("a tree missing a commit the branch carried is red, and names the commit", () => {
  const f = fixture();
  const r = carry(f.dir, f.base, f.branch, f.one);
  expect(r.code === 1, `expected exit 1, got ${r.code}: ${r.out}`);
  expect(r.out.includes("in=2 out=1"), `expected in=2 out=1: ${r.out}`);
  expect(r.out.includes("dropped: E carries the test"), `expected E named as dropped: ${r.out}`);
  // The count branch and the different-commits branch both exit 1 and both name E, so the verdict line
  // is the only thing that says which one ran. Without this the count check could be deleted and the
  // test would still pass on the branch below it.
  expect(r.out.includes("does not carry every commit"), `expected the count verdict: ${r.out}`);
});

Deno.test("a tree with the same count but a different commit is red", () => {
  const f = fixture();
  const r = carry(f.dir, f.base, f.branch, f.swapped);
  expect(r.code === 1, `expected exit 1, got ${r.code}: ${r.out}`);
  expect(r.out.includes("in=2 out=2"), `expected equal counts: ${r.out}`);
  expect(r.out.includes("same count, different commits"), `expected the different-commits verdict: ${r.out}`);
  expect(r.out.includes("dropped: E carries the test"), `expected E named: ${r.out}`);
});

Deno.test("a rebased tree that carries both commits is green and prints the counts", () => {
  const f = fixture();
  const r = carry(f.dir, f.base, f.branch, f.all);
  expect(r.code === 0, `expected exit 0, got ${r.code}: ${r.out}`);
  expect(r.out.includes("in=2 out=2"), `expected in=2 out=2: ${r.out}`);
  expect(r.out.includes("GREEN"), `expected GREEN: ${r.out}`);
});

Deno.test("an unreadable --from is red, not an empty comparison", () => {
  const f = fixture();
  const r = carry(f.dir, f.base, "no-such-branch", f.all);
  expect(r.code === 1, `expected exit 1 on an unreadable ref, got ${r.code}: ${r.out}`);
  expect(r.out.includes("cannot read ref: no-such-branch"), `expected the ref named: ${r.out}`);
});

Deno.test("an unreadable --base is red, not an empty comparison", () => {
  const f = fixture();
  const r = carry(f.dir, "deadbeef", f.branch, f.all);
  expect(r.code === 1, `expected exit 1 on an unreadable base, got ${r.code}: ${r.out}`);
  expect(r.out.includes("cannot read ref: deadbeef"), `expected the base named: ${r.out}`);
});

Deno.test("when the branch is the commit under test it says so instead of claiming a comparison", () => {
  const f = fixture();
  const r = carry(f.dir, f.base, f.branch, f.branch);
  expect(r.code === 0, `expected exit 0, got ${r.code}: ${r.out}`);
  expect(r.out.includes("compared nothing"), `expected the honest line: ${r.out}`);
});

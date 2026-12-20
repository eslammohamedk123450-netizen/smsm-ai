// The gate's "is this publish in dev" step, tested on a fixture repository.
//
// On 20 Dec the live tree sat three days outside dev: the deploy lane committed on release/v1,
// release/v1 became what serves, and nothing merged it back. telegram-webhook then became unpublishable
// because a recorded sha was not in the repo, and 38 files lived on one side only. The rule that would
// have prevented it was in a person's head, and a rule in a head holds until the first person forgets.
//
// So the guard is a step, and this file holds it to the three directions the step must answer: a publish
// from dev passes, a publish from a branch already merged into dev passes, and a publish from a branch
// that is not in dev is refused. The verdicts are read as exit codes, not as text: a test that matches a
// sentence stays green when the sentence is right and the rule is gone.
//
// The unreadable-ref cases are here for the same reason lane_carry's are: a guard that reads a typo as
// "nothing to compare" prints green on the case it exists to catch.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/dev_branch_check.sh`;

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

function check(repo: string, rev: string, dev = "dev", branch = ""): { code: number; out: string } {
  const args = [SCRIPT, "--repo", repo, "--rev", rev, "--dev", dev];
  if (branch) args.push("--branch", branch);
  const result = new Deno.Command("sh", { args, cwd: repo, stdout: "piped", stderr: "piped" }).outputSync();
  const out = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
  return { code: result.code, out: out.trim() };
}

type Fixture = { dir: string; dev: string; merged: string; loose: string };

/** A repo with a dev branch, a branch merged into it (its tip is not dev's tip, so a pass cannot come
 *  from the two shas being equal), and a branch that is not in dev. */
function fixture(): Fixture {
  const dir = Deno.makeTempDirSync({ prefix: "dev-branch-" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  commit(dir, "a.txt", "A");
  git(dir, "branch", "dev");
  git(dir, "checkout", "-q", "-b", "work", "dev");
  commit(dir, "b.txt", "B is the change");
  const merged = commit(dir, "c.txt", "C carries the test");
  git(dir, "checkout", "-q", "dev");
  git(dir, "merge", "-q", "--no-ff", "-m", "merge work into dev", "work");
  const devTip = git(dir, "rev-parse", "dev").out;
  git(dir, "checkout", "-q", "-b", "loose", "dev");
  const loose = commit(dir, "d.txt", "D was never merged");
  return { dir, dev: devTip, merged, loose };
}

Deno.test("a publish from dev passes", () => {
  const f = fixture();
  const r = check(f.dir, f.dev);
  if (r.code !== 0) throw new Error(`expected pass, got ${r.code}:\n${r.out}`);
});

Deno.test("a publish from a branch that is merged into dev passes", () => {
  const f = fixture();
  if (f.merged === f.dev) throw new Error("fixture is wrong: the merged branch tip equals dev's tip");
  const r = check(f.dir, f.merged);
  if (r.code !== 0) throw new Error(`expected pass, got ${r.code}:\n${r.out}`);
});

Deno.test("a publish from a branch that is not in dev is refused", () => {
  const f = fixture();
  const r = check(f.dir, f.loose);
  if (r.code === 0) throw new Error(`expected a refusal, got a pass:\n${r.out}`);
});

Deno.test("a named branch that is not in dev is refused even when the sha is in dev", () => {
  const f = fixture();
  const r = check(f.dir, f.dev, "dev", f.loose);
  if (r.code === 0) throw new Error(`expected a refusal, got a pass:\n${r.out}`);
});

Deno.test("an unreadable dev ref is refused, not passed blind", () => {
  const f = fixture();
  const r = check(f.dir, f.dev, "origin/dev-typo");
  if (r.code === 0) throw new Error(`expected a refusal, got a pass:\n${r.out}`);
});

Deno.test("an unreadable commit is refused, not passed blind", () => {
  const f = fixture();
  const r = check(f.dir, "0000000000000000000000000000000000000000");
  if (r.code === 0) throw new Error(`expected a refusal, got a pass:\n${r.out}`);
});

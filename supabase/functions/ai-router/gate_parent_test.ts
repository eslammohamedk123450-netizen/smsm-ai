// The gate's parent step, tested on a fixture repository.
//
// On 17 Dec three branches reached publish with a base older than the live tip. The last one,
// 9579011, had merge-base 4fce4e30 while the tip was three commits ahead: publishing it would have
// dropped v513, v514 and v515 without a red step, because the suite is green on both trees. This
// builds the repository where that happens and holds the script to refusing, and it holds the pass
// case to printing both shas - a green that does not show its two numbers is a word, not evidence.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/parent_check.sh`;
const GATE = `${HERE}../../../scripts/gate.sh`;

function run(cwd: string, args: string[]): { code: number; out: string } {
  const result = new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

function git(cwd: string, ...args: string[]): string {
  const result = run(cwd, args);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.out}`);
  return result.out;
}

function script(repo: string, branch: string, live?: string): { code: number; out: string } {
  const args = [SCRIPT, repo, branch];
  if (live) args.push(live);
  const result = new Deno.Command("sh", { args, stdout: "piped", stderr: "piped" }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

/** A repository where the live tip (B) is ahead of the branch being published (C, cut from A). */
function fixture(): { dir: string; old: string; live: string; stale: string; fresh: string } {
  const dir = Deno.makeTempDirSync({ prefix: "gate-parent-" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  Deno.writeTextFileSync(`${dir}/a.txt`, "a\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "A");
  const old = git(dir, "rev-parse", "HEAD");
  Deno.writeTextFileSync(`${dir}/b.txt`, "b\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "B");
  const live = git(dir, "rev-parse", "HEAD");
  // Cut from A: the branch that would drop B.
  git(dir, "checkout", "-q", "-b", "old-work", old);
  Deno.writeTextFileSync(`${dir}/c.txt`, "c\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "C");
  const stale = git(dir, "rev-parse", "HEAD");
  // Cut from B: the branch that carries the tip.
  git(dir, "checkout", "-q", "-b", "new-work", live);
  Deno.writeTextFileSync(`${dir}/d.txt`, "d\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "D");
  const fresh = git(dir, "rev-parse", "HEAD");
  git(dir, "update-ref", "refs/remotes/origin/release/v1", live);
  git(dir, "update-ref", "refs/remotes/origin/old-work", stale);
  git(dir, "update-ref", "refs/remotes/origin/new-work", fresh);
  return { dir, old, live, stale, fresh };
}

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a branch cut from an older tree is refused, and both shas are printed", () => {
  const { dir, live, old } = fixture();
  const result = script(dir, "origin/old-work");
  check(result.code === 1, `the stale branch passed: ${result.out}`);
  check(result.out.includes(`base=${old.slice(0, 7)}`), `the base sha is not printed: ${result.out}`);
  check(result.out.includes(`live=${live.slice(0, 7)}`), `the live sha is not printed: ${result.out}`);
  check(result.out.includes("drops"), `the refusal does not say what publishing it would drop: ${result.out}`);
});

Deno.test("a branch based on the live tip passes, and still prints both shas", () => {
  const { dir, live } = fixture();
  const result = script(dir, "origin/new-work");
  check(result.code === 0, `a branch based on the tip was refused: ${result.out}`);
  check(result.out.includes(`base=${live.slice(0, 7)} live=${live.slice(0, 7)}`), `the pass line does not show the two shas: ${result.out}`);
});

Deno.test("a ref that cannot be read is refused, not passed blind", () => {
  const { dir } = fixture();
  const result = script(dir, "origin/does-not-exist");
  check(result.code === 1, `an unreadable ref passed: ${result.out}`);
  check(result.out.includes("cannot read both refs"), result.out);
});

Deno.test("the live ref can be pointed elsewhere, and the gate calls this step", async () => {
  const { dir, fresh } = fixture();
  // origin/new-work as the live tip: origin/old-work was cut before it.
  const result = script(dir, "origin/old-work", "origin/new-work");
  check(result.code === 1, `a branch behind the named tip passed: ${result.out}`);
  check(result.out.includes(`live=${fresh.slice(0, 7)}`), result.out);
  // The step is wired: a step that is never called is the failure this whole file is about.
  const gate = await Deno.readTextFile(GATE);
  check(gate.includes('step "the branch is based on the live tip" parent_check'), "the gate does not run the parent step");
  check(gate.includes("--branch"), "the gate takes no branch to compare");
  // The cheap check fails first: a branch cut from an old tree should not pay for the suite to find out.
  const parentAt = gate.indexOf('step "the branch is based on the live tip"');
  // The suite is two steps since 21 Dec (one 97-second step was cut by runners that stop at 120); the
  // ordering claim is unchanged, and it is checked against the first of them.
  const suiteAt = gate.indexOf('step "every test under supabase/functions/_shared"');
  check(parentAt > 0 && suiteAt > 0 && parentAt < suiteAt, "the parent check runs after the suite, so a stale base pays two minutes to learn it");
});

// The gate's live-tip step, tested on a fixture repository.
//
// The case it exists for cannot be built in the real repo: a stale local release/v1 that makes a branch
// cut from an old tree pass. That is exactly what the first version of the step did on 16 Dec - local
// ref 453056fd, live tip ebb0a04d, and the step printed "the change contains the live tip 453056fd".
// So this builds a repository where the two refs disagree, and holds the script to refusing.

const HERE = new URL(".", import.meta.url).pathname;
const SCRIPT = `${HERE}../../../scripts/live_tip.sh`;

function run(cwd: string, args: string[]): { code: number; out: string } {
  const result = new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

function git(cwd: string, ...args: string[]): string {
  const result = run(cwd, args);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.out}`);
  return result.out;
}

function script(repo: string, target: string): { code: number; out: string } {
  const result = new Deno.Command("sh", { args: [SCRIPT, repo, target], stdout: "piped", stderr: "piped" }).outputSync();
  return { code: result.code, out: new TextDecoder().decode(result.stdout).trim() };
}

/** A repository with a live tip (B) that an older branch (C) does not contain, and a stale local ref. */
function fixture(): { dir: string; old: string; live: string; branch: string } {
  const dir = Deno.makeTempDirSync({ prefix: "live-tip-" });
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
  // A branch cut from A: it does not contain the live tip.
  git(dir, "checkout", "-q", "-b", "old-work", old);
  Deno.writeTextFileSync(`${dir}/c.txt`, "c\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "C");
  const branch = git(dir, "rev-parse", "HEAD");
  // The two refs disagree: origin has the live tip, the local branch is stale at A.
  git(dir, "update-ref", "refs/remotes/origin/release/v1", live);
  git(dir, "update-ref", "refs/heads/release/v1", old);
  return { dir, old, live, branch };
}

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a branch cut from an older tree is refused, even when a stale local ref contains it", () => {
  const { dir, branch } = fixture();
  const result = script(dir, branch);
  check(result.code === 1, `the old branch passed the live-tip check: ${result.out}`);
  check(result.out.includes("origin/release/v1"), `the refusal does not name the ref it read: ${result.out}`);
  check(result.out.includes("does not contain"), result.out);
});

Deno.test("a change that contains the live tip passes and names the ref and its sha", () => {
  const { dir, live } = fixture();
  const result = script(dir, live);
  check(result.code === 0, `the live tip itself was refused: ${result.out}`);
  check(result.out.includes("origin/release/v1"), result.out);
  check(result.out.includes(live.slice(0, 7)), `the pass message does not name the tip's sha: ${result.out}`);
});

Deno.test("no ref to compare refuses rather than passing blind", () => {
  const { dir, live } = fixture();
  git(dir, "update-ref", "-d", "refs/remotes/origin/release/v1");
  const result = script(dir, live);
  check(result.code === 1, `the check passed with nothing to compare: ${result.out}`);
  check(result.out.includes("cannot be compared"), result.out);
});

Deno.test("a working-tree gate is not compared, because it is not a commit gate", () => {
  const { dir } = fixture();
  const result = script(dir, "--worktree");
  check(result.code === 0, `a working-tree gate was refused by the live-tip step: ${result.out}`);
  check(result.out.includes("not a commit gate"), result.out);
});

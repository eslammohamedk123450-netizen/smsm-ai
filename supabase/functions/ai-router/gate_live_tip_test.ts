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

function script(repo: string, target: string, env: Record<string, string> = {}): { code: number; out: string } {
  const result = new Deno.Command("sh", {
    args: [SCRIPT, repo, target],
    env: { ...env },
    stdout: "piped",
    stderr: "piped",
  }).outputSync();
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

// 17 Dec: the comparison moved from the branch head to the bytes that are deployed, per function. The
// case it exists for is a one-function fix: it contains what is running, and it does not contain the
// branch head, which carries work that has never been published. The old rule refused it, and a held
// commit behind the head then blocked a fix for a live defect.

/** The same repository, with a deploy record for one function. */
function withDeployRecord(dir: string, fn: string, sha: string): string {
  const records = `${dir}/deploy-records`;
  Deno.mkdirSync(records, { recursive: true });
  Deno.writeTextFileSync(`${records}/${fn}.txt`, `${sha} 2026-12-17T15:00:00Z\n`);
  return records;
}

Deno.test("a one-function fix passes when it contains what is deployed, and the branch-head rule would refuse it", () => {
  const { dir, old, branch } = fixture();
  const records = withDeployRecord(dir, "ai-router", old);
  const deployed = script(dir, branch, { DEPLOY_RECORDS_DIR: records });
  check(deployed.code === 0, `a change that contains the deployed bytes was refused: ${deployed.out}`);
  check(deployed.out.includes("ai-router"), `the pass message does not name the function: ${deployed.out}`);
  check(deployed.out.includes(old.slice(0, 7)), `the pass message does not name the deployed sha: ${deployed.out}`);
  // The proof that this is a change and not a loosening: the branch-head rule refuses the same commit.
  const byRef = script(dir, branch, { DEPLOY_RECORDS_DIR: records, LIVE_TIP_MODE: "ref" });
  check(byRef.code === 1, `the branch-head rule accepted the same commit, so this test proves nothing: ${byRef.out}`);
});

Deno.test("a change that does not contain what is deployed for a function is refused, and the function is named", () => {
  const { dir, live, branch } = fixture();
  // The live tip is not in the branch, so deploying the branch would revert it.
  const records = withDeployRecord(dir, "ai-router", live);
  const result = script(dir, branch, { DEPLOY_RECORDS_DIR: records });
  check(result.code === 1, `a change missing the deployed bytes passed: ${result.out}`);
  check(result.out.includes("ai-router"), `the refusal does not name the function: ${result.out}`);
  check(result.out.includes("does not contain what is deployed for"), result.out);
});

Deno.test("a deploy record whose sha this checkout does not have refuses rather than passing blind", () => {
  const { dir, branch } = fixture();
  const records = withDeployRecord(dir, "ai-router", "0123456789012345678901234567890123456789");
  const result = script(dir, branch, { DEPLOY_RECORDS_DIR: records });
  check(result.code === 1, `an unreadable deploy record passed: ${result.out}`);
  check(result.out.includes("not in this checkout"), result.out);
});

Deno.test("with no deploy records the comparison falls back to the ref and says so", () => {
  const { dir, branch } = fixture();
  const result = script(dir, branch, { DEPLOY_RECORDS_DIR: `${dir}/no-such-records` });
  check(result.code === 1, result.out);
  check(result.out.includes("no deploy records"), `the step changed its comparison silently: ${result.out}`);
  check(result.out.includes("origin/release/v1"), result.out);
});

Deno.test("the deployed-shas file decides, and a function missing from it is refused by name", () => {
  const { dir, old, branch } = fixture();
  const shas = `${dir}/deploy-shas.txt`;
  Deno.writeTextFileSync(shas, `# <sha> <function>\n${old} ai-router\n`);
  const ok = script(dir, branch, { DEPLOYED_SHAS_FILE: shas });
  check(ok.code === 0, `a change that contains the recorded deploy was refused: ${ok.out}`);
  check(ok.out.includes("deploy-shas.txt"), `the pass does not say which file it read: ${ok.out}`);

  Deno.writeTextFileSync(shas, `${old} ai-router\n${"f".repeat(40)} telegram-webhook\n`);
  const bad = script(dir, branch, { DEPLOYED_SHAS_FILE: shas });
  check(bad.code === 1, `a sha this checkout does not have passed: ${bad.out}`);
  check(bad.out.includes("telegram-webhook"), `the refusal does not name the function: ${bad.out}`);
});

// 17 Dec, second scope correction: the step compared every deployed function, so a fix for one was held
// behind another function's newer deploy - the branch-head trap one level down. deploy-functions.sh
// deploys one function at a time, so the step takes the function being deployed and compares that one.

Deno.test("a function-scoped gate compares only the function being deployed", () => {
  const { dir, old, live, branch } = fixture();
  const shas = `${dir}/deploy-shas.txt`;
  // ai-router is deployed at a commit the branch contains; telegram-webhook is deployed at one it does not.
  Deno.writeTextFileSync(shas, `${old} ai-router\n${live} telegram-webhook\n`);

  const all = script(dir, branch, { DEPLOYED_SHAS_FILE: shas });
  check(all.code === 1, `the unscoped comparison passed, so this test proves nothing: ${all.out}`);
  check(all.out.includes("telegram-webhook"), all.out);

  const scoped = script(dir, branch, { DEPLOYED_SHAS_FILE: shas, GATE_FUNCTION: "ai-router" });
  check(scoped.code === 0, `a fix for ai-router was held behind telegram-webhook: ${scoped.out}`);
  check(scoped.out.includes("compared ai-router only"), `the pass does not say it was scoped: ${scoped.out}`);
  check(!scoped.out.includes("telegram-webhook"), `a scoped run still compared another function: ${scoped.out}`);

  // And the scope cannot be used to dodge: the same flag on the function that is behind still refuses.
  const behind = script(dir, branch, { DEPLOYED_SHAS_FILE: shas, GATE_FUNCTION: "telegram-webhook" });
  check(behind.code === 1, `the scope let a stale function through: ${behind.out}`);
});

Deno.test("the --function argument works as well as the environment", () => {
  const { dir, old, branch } = fixture();
  const shas = `${dir}/deploy-shas.txt`;
  Deno.writeTextFileSync(shas, `${old} ai-router\n`);
  const result = new Deno.Command("sh", { args: [SCRIPT, dir, branch, "--function", "ai-router"], env: { DEPLOYED_SHAS_FILE: shas }, stdout: "piped", stderr: "piped" }).outputSync();
  const out = new TextDecoder().decode(result.stdout);
  check(result.code === 0, out);
  check(out.includes("compared ai-router only"), out);
});

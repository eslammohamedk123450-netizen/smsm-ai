// The gate is a certificate, and a certificate that was written by hand certifies nothing.
//
// On 2026-12-10 the committed gate had three fingerprints rewritten in place, with `generatedAt`
// left at a time before those entries existed in that form. The file still said "generated", still
// said when, and neither was true. Nothing caught it, because the check that catches it existed and
// nothing ran it.
//
// So this test runs that check: it executes the generator in --check mode, which re-runs every
// skill test and compares the committed fingerprints with what a fresh run produces, and fails when
// they differ. An edit by hand cannot pass it unless the edit is exactly what a real run produces -
// and if it is, it is not a lie, only a shortcut with a stale timestamp.
//
// The nested run executes this same file, so it is skipped there: the outer run is the one that
// answers, and the nested runner is doing the comparing.
Deno.test("gate: the committed gate matches a fresh run, so an edit by hand cannot pass", async () => {
  if (Deno.env.get("SKILL_GATE_CHECK_NESTED") === "1") return;

  // This test runs a generator that opens the gate before it runs anything: the file on disk holds a
  // bootstrap placeholder for the length of the nested run. `--check` puts the previous file back on
  // every exit path it controls, but a killed child - a suite run under a timeout, a Ctrl-C - leaves
  // the placeholder behind, and the next `git add -A` commits a gate that says every skill is proven
  // by nothing. That happened on 22 Dec and the reviewer caught it in the diff.
  //
  // So the test takes its own copy and puts it back whatever happens to the child. The generator's
  // guard is still the guard; this is the test refusing to be the trap.
  const gateFile = new URL("../registry-gate.ts", import.meta.url);
  const before = await Deno.readTextFile(gateFile);

  const repo = new URL("../../../../../", import.meta.url).pathname.replace(/\/$/, "");
  const command = new Deno.Command(Deno.execPath(), {
    cwd: repo,
    env: { SKILL_GATE_CHECK_NESTED: "1" },
    args: [
      "run",
      "--allow-read",
      "--allow-write",
      "--allow-run",
      "--allow-env",
      "--allow-net",
      "--node-modules-dir=auto",
      "supabase/functions/ai-router/skills/verify/run.ts",
      "--check",
    ],
    stdout: "piped",
    stderr: "piped",
  });
  let code: number;
  let said: string;
  try {
    const output = await command.output();
    code = output.code;
    said = new TextDecoder().decode(output.stdout) + new TextDecoder().decode(output.stderr);
  } finally {
    const after = await Deno.readTextFile(gateFile).catch(() => null);
    if (after !== null && after !== before) await Deno.writeTextFile(gateFile, before);
  }
  if (code !== 0) {
    throw new Error(`the committed gate does not match a fresh run:\n${said.slice(-2000)}`);
  }
  if (!said.includes("committed gate matches")) {
    throw new Error(`the check did not say what it found, so it is not evidence:\n${said.slice(-800)}`);
  }
});

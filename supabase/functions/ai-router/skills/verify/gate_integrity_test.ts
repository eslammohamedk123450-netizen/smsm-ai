// Independent check of the skill gate file, written by the deploy-lane reviewer rather than by the
// lane that writes the gate. `skills/verify/run.ts` proves the gate it just produced; this proves
// the gate that is committed, from the outside, without trusting the runner's own bookkeeping.
//
//   G1 every test name the gate credits exists in the file it credits
//   G2 every fingerprint still matches the spec and the test sources on this tree
//   G3 every skill is verified or refused, and every skill-naming test is carried by a gate entry
//
// Run from the repo root: deno test -A --node-modules-dir=auto supabase/functions/ai-router/skills/verify/gate_integrity_test.ts
// (--node-modules-dir=auto is needed because a skill module imports npm:fflate.)
const HERE = new URL("./", import.meta.url);
// REPO lets the same file be pointed at any checkout; without it, it reads the tree it lives in.
const REPO = Deno.env.get("REPO");
const skillsDir = REPO
  ? `${REPO}/supabase/functions/ai-router/skills`
  : new URL("..", HERE).pathname.replace(/\/$/, "");

const { SKILL_GATE } = await import(`file://${skillsDir}/registry-gate.ts`);
const { specFingerprint, skillIdOfName } = await import(`file://${skillsDir}/gate.ts`);
const { ALL_SKILLS } = await import(`file://${skillsDir}/all.ts`);

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const ids: string[] = ALL_SKILLS.map((s: { id: string }) => s.id);
const verified = new Map<string, any>(SKILL_GATE.verified.map((e: any) => [e.id, e]));

type Names = { literal: string[]; template: string[]; quoted: Set<string> };

/** Every test name a file can produce: the string literals it passes to Deno.test, and the
 *  templates it passes instead (a loop over ids writes `Deno.test(`${id}: ...`)`, so the name is
 *  only real at run time). Quoted strings are kept so a template name can be tied to the ids the
 *  file actually iterates. */
function namesIn(file: string): Names {
  const src = Deno.readTextFileSync(`${skillsDir}/${file}`);

  // Which identifiers in this file register a test. Deno.test itself, plus the wrappers a test file
  // declares for itself: `const t = Deno.test.bind(Deno)`, `const t = Deno.test`, or a local
  // `function t(...)` whose body calls one of those (media.test.ts wraps every test to restore the
  // environment). "test" and "it" are accepted as conventional names because that is what a wrapper
  // is called in practice.
  const callees = new Set<string>(["Deno.test", "test", "it"]);
  for (const m of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*Deno\.test(?:\s*\.bind\([^)]*\))?/g)) callees.add(m[1]);
  for (const m of src.matchAll(/function\s+(\w+)\s*\(/g)) {
    const body = src.slice(m.index ?? 0, (m.index ?? 0) + 800);
    if (/Deno\.test|denoTest\(/.test(body)) callees.add(m[1]);
  }
  const call = [...callees].map((name) => name.replace(/\./g, "\\.")).join("|");
  const re = new RegExp(`(?:${call})\\(\\s*("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)`, "g");

  const literal: string[] = [];
  const template: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const raw = m[1];
    if (raw[0] === "`") {
      template.push(raw.slice(1, -1));
      continue;
    }
    try {
      literal.push(raw[0] === '"' ? JSON.parse(raw) : raw.slice(1, -1).replace(/\\'/g, "'"));
    } catch {
      literal.push(raw.slice(1, -1));
    }
  }
  const quoted = new Set<string>();
  for (const n of src.matchAll(/["']([A-Za-z][\w.]*\.[\w.]+)["']/g)) quoted.add(n[1]);
  return { literal, template, quoted };
}

Deno.test("G1 every test name the gate credits exists in the file it credits", () => {
  const missing: string[] = [];
  const viaTemplate: string[] = [];
  for (const entry of SKILL_GATE.verified) {
    const names: Names[] = entry.files.map((f: string) => namesIn(f));
    for (const credited of entry.tests) {
      if (names.some((set) => set.literal.includes(credited))) continue;
      // A template name matches when the file writes the same tail after the id (`: <what it
      // proves>`) and the credited id appears in that file as a quoted string, so the template can
      // actually produce this name at run time.
      const id = skillIdOfName(credited, ids);
      const tail = id ? credited.slice(id.length) : "";
      // The id in a template name can come from an imported list (`${spec.id}: ...`), so it is not
      // always a quoted literal in the file. What is checkable is that the file writes a Deno.test
      // template whose text ends with this name's tail after the id. That ties the name to the
      // file; it does not prove the id was ever fed to it, which is why the tail match is reported.
      const templated = id !== "" && tail !== "" &&
        names.some((set) => set.template.some((t) => t.endsWith(tail) && t.includes("${")));
      if (templated) {
        viaTemplate.push(credited);
        continue;
      }
      missing.push(`${entry.id}: "${credited}"`);
    }
  }
  if (viaTemplate.length > 0) {
    console.log(`G1: ${viaTemplate.length} credited names come from a template literal in the file (matched by the name's tail, not as a literal):`);
    for (const name of viaTemplate.slice(0, 5)) console.log(`  ~ ${name}`);
  }
  assert(missing.length === 0, `credited but not in the test file(s): ${missing.slice(0, 5).join(" | ")}`);
});

Deno.test("G2 every fingerprint still matches the spec and the test sources on this tree", () => {
  const stale: string[] = [];
  for (const entry of SKILL_GATE.verified) {
    const skill = ALL_SKILLS.find((s: { id: string }) => s.id === entry.id);
    assert(skill, `gate credits a skill the registry does not ship: ${entry.id}`);
    const sources = entry.files.map((f: string) => Deno.readTextFileSync(`${skillsDir}/${f}`));
    if (specFingerprint(skill, sources) !== entry.fingerprint) stale.push(entry.id);
  }
  assert(stale.length === 0, `stale fingerprints (${stale.length}): ${stale.slice(0, 8).join(", ")}`);
});

Deno.test("G3 every skill is verified or refused, and every skill-naming test is carried", () => {
  const covered = new Set<string>([
    ...SKILL_GATE.verified.map((e: any) => e.id),
    ...SKILL_GATE.refused.map((r: any) => r.id),
  ]);
  const uncovered = ids.filter((id: string) => !covered.has(id));
  assert(uncovered.length === 0, `skills the gate never mentions: ${uncovered.join(", ")}`);

  const dropped: string[] = [];
  const gateFiles: string[] = [...new Set<string>(SKILL_GATE.verified.flatMap((e: any) => e.files as string[]))];
  for (const f of gateFiles) {
    for (const name of namesIn(f).literal) {
      const id = skillIdOfName(name, ids);
      if (!id) continue;
      const entry = verified.get(id);
      const carried = entry
        ? entry.tests.includes(name)
        : SKILL_GATE.refused.some((r: any) => r.id === id && (r.tests ?? []).includes(name));
      if (!carried) dropped.push(`${id}: "${name}"`);
    }
  }
  assert(dropped.length === 0, `tests naming a skill that no gate entry carries (${dropped.length}): ${dropped.slice(0, 5).join(" | ")}`);
});

Deno.test("G4 every test file that names a skill is read by that skill's gate entry", () => {
  // The gate reads exactly the files its entries list. A test that lands in a file no entry lists
  // runs in the suite and proves nothing about the skill, and nothing else notices: the runner only
  // looks at the files it ran, and the gate only credits what it read.
  const creditedFor = new Map<string, Set<string>>();
  for (const entry of SKILL_GATE.verified) {
    for (const f of entry.files) {
      if (!creditedFor.has(f)) creditedFor.set(f, new Set());
      creditedFor.get(f)!.add(entry.id);
    }
  }
  // Every test file the suite runs, not only the credited ones: a file no entry lists is exactly
  // the case this check exists for.
  const allTestFiles = new Set<string>(creditedFor.keys());
  const walk = (dir: string, rel: string) => {
    for (const entry of Deno.readDirSync(`${skillsDir}/${dir}`)) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "verify") continue;
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory) walk(nextRel, nextRel);
      else if (entry.isFile && /(?:\.test|_test)\.ts$/.test(entry.name)) allTestFiles.add(nextRel);
    }
  };
  walk("", "");

  const unread: string[] = [];
  for (const file of [...allTestFiles]) {
    if (!Deno.statSync(`${skillsDir}/${file}`).isFile) continue;
    const names = namesIn(file);
    for (const name of names.literal) {
      const id = skillIdOfName(name, ids);
      if (!id) continue;
      if (!creditedFor.get(file)?.has(id)) unread.push(`${file}: "${name}" proves ${id}, which this file is not credited for`);
    }
  }
  assert(unread.length === 0, `tests in files their skill's entry does not read (${unread.length}): ${unread.slice(0, 4).join(" | ")}`);
});

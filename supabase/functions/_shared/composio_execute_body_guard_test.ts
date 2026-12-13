// Every execute call in this repo sends one of the vendor's two body shapes and nothing invented.
//
// The vendor's execute endpoint takes `arguments` OR `text`, and sending both is a hard 400:
//   Error in payload.text.arguments: Only one of 'text' or 'arguments' must be provided
// `toolkit_versions` belongs to the tools catalog call, not to execute. It is tolerated there,
// which is exactly why it survived: it never failed loudly on its own, it just rode along.
//
// This guard reads the source, not a mock, so a new execute call anywhere in supabase/functions
// is covered the day it is written.
const EXECUTE = "/tools/execute/";
const WINDOW = 14;

/** Source lines with comments removed, so a comment naming the bad field is not an offence. */
function codeLines(path: string): string[] {
  return Deno.readTextFileSync(path).split("\n").map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return "";
    const at = line.indexOf("//");
    return at >= 0 ? line.slice(0, at) : line;
  });
}

function sourceFiles(root: URL): string[] {
  const out: string[] = [];
  for (const entry of Deno.readDirSync(root)) {
    const url = new URL(entry.name + (entry.isDirectory ? "/" : ""), root);
    if (entry.isDirectory) out.push(...sourceFiles(url));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith("_test.ts")) out.push(url.pathname);
  }
  return out;
}

Deno.test("no execute body carries toolkit_versions", () => {
  const offenders: string[] = [];
  for (const path of sourceFiles(new URL("../", import.meta.url))) {
    const lines = codeLines(path);
    lines.forEach((line, i) => {
      if (!line.includes(EXECUTE)) return;
      const body = lines.slice(i, i + WINDOW).join("\n");
      if (body.includes("toolkit_versions")) offenders.push(`${path.split("/supabase/")[1]}:${i + 1}`);
    });
  }
  if (offenders.length > 0) {
    throw new Error(`execute body sends toolkit_versions at ${offenders.join(", ")}`);
  }
});

Deno.test("no execute body sends text and arguments together", () => {
  const offenders: string[] = [];
  for (const path of sourceFiles(new URL("../", import.meta.url))) {
    const lines = codeLines(path);
    lines.forEach((line, i) => {
      if (!line.includes(EXECUTE)) return;
      const body = lines.slice(i, i + WINDOW).join("\n");
      if (/\btext:/.test(body) && /\barguments:/.test(body)) offenders.push(`${path.split("/supabase/")[1]}:${i + 1}`);
    });
  }
  if (offenders.length > 0) {
    throw new Error(`execute body sends both text and arguments at ${offenders.join(", ")}`);
  }
});

// Point the Deno std assert import at the local shim, and nothing else.
//
// Only the assert module is remapped. Any other deno.land import is left alone, so a test that needs
// something the shim does not provide fails on the import instead of quietly running without it.
// Both spellings of the same module: the deno.land URL and the jsr specifier.
const ASSERT = [
  /^https:\/\/deno\.land\/std@[\d.]+\/assert\/mod\.ts$/,
  /^jsr:@std\/assert(@[^/]+)?$/,
  /^https:\/\/jsr\.io\/@std\/assert\/[\d.]+\/mod\.ts$/,
];

// npm:fflate@0.8.2/x -> fflate/x, resolved from the repo's node_modules, so the test uses the same
// package Deno would fetch. If it is not installed, node's own "module not found" says so by name.
const NPM = /^npm:(?:@[^/]+\/)?[^@/]+(?:@[^/]+)?(\/.*)?$/;

export async function resolve(specifier, context, nextResolve) {
  if (ASSERT.some((pattern) => pattern.test(specifier))) {
    return { url: new URL("./assert.ts", import.meta.url).href, shortCircuit: true };
  }
  if (specifier.startsWith("npm:")) {
    const withoutProtocol = specifier.slice(4);
    const slash = withoutProtocol.startsWith("@") ? withoutProtocol.indexOf("/") : 0;
    const at = withoutProtocol.indexOf("@", slash);
    const bare = at === -1
      ? withoutProtocol
      : withoutProtocol.slice(0, at) + (withoutProtocol.slice(at).match(/^@[^/]+(\/.*)$/)?.[1] ?? "");
    return nextResolve(bare, context);
  }
  return nextResolve(specifier, context);
}

// A .md imported with { type: "text" } is a string module in Deno; node has no text format, so it is
// read here and handed over as a module whose default export is the file's text.
export async function load(url, context, nextLoad) {
  if (url.endsWith(".md")) {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(new URL(url), "utf8");
    return { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(text)};` };
  }
  return nextLoad(url, context);
}

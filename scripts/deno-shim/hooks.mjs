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

export async function resolve(specifier, context, nextResolve) {
  if (ASSERT.some((pattern) => pattern.test(specifier))) {
    return { url: new URL("./assert.ts", import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

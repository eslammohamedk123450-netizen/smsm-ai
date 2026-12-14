// Planted on purpose, in a throwaway branch: a genuinely failing test, to prove that a red test
// stops the publish. Removed with the branch.
Deno.test("planted: this test fails so the publish must not happen", () => {
  throw new Error("planted failure: the publish must be held by this");
});
